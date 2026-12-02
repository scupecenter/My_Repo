-- Q-02: per-photo QC review inside task photo slots.
-- Additive only: four columns on document_files (pending|accepted|rejected, reason, reviewer, time), a guard that keeps an accepted photo
-- from being superseded or withdrawn, and three functions. A rejected photo is never deleted: it stays a version with its reason.
-- The switch is photo_rules.review_required of the placement (document type); default OFF, so nothing changes until it is turned on.

ALTER TABLE document_files ADD COLUMN IF NOT EXISTS qc_status text NOT NULL DEFAULT 'pending';
ALTER TABLE document_files ADD COLUMN IF NOT EXISTS qc_reason text;
ALTER TABLE document_files ADD COLUMN IF NOT EXISTS qc_by uuid;
ALTER TABLE document_files ADD COLUMN IF NOT EXISTS qc_at timestamptz;
DO $$ BEGIN
  ALTER TABLE document_files ADD CONSTRAINT document_files_qc_status_check CHECK (qc_status IN ('pending', 'accepted', 'rejected'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE INDEX IF NOT EXISTS document_files_qc_idx ON document_files (slot_id) WHERE is_current AND withdrawn_at IS NULL;

CREATE OR REPLACE FUNCTION doc_files_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_user = 'pmis_reset_owner' AND public.data_reset_deleting() THEN RETURN OLD; END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a stored document file is never deleted (withdraw or supersede it)' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF (to_jsonb(NEW) - 'is_current' - 'superseded_by' - 'withdrawn_at' - 'withdrawn_by' - 'approved_date' - 'stored_name' - 'qc_status' - 'qc_reason' - 'qc_by' - 'qc_at')
     IS DISTINCT FROM (to_jsonb(OLD) - 'is_current' - 'superseded_by' - 'withdrawn_at' - 'withdrawn_by' - 'approved_date' - 'stored_name' - 'qc_status' - 'qc_reason' - 'qc_by' - 'qc_at') THEN
    RAISE EXCEPTION 'the content columns of a stored document file never change' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.qc_status = 'accepted' AND ((OLD.is_current AND NOT NEW.is_current) OR (OLD.withdrawn_at IS NULL AND NEW.withdrawn_at IS NOT NULL)) THEN
    RAISE EXCEPTION 'an accepted photo is locked (it cannot be replaced or withdrawn)' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.qc_status IS DISTINCT FROM OLD.qc_status AND OLD.qc_status <> 'pending' THEN
    RAISE EXCEPTION 'a photo decision is final (upload a new photo into the slot)' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;

-- Is the QC switch on for this slot? The published version the slot was built from wins; else the live placement.
CREATE OR REPLACE FUNCTION doc_photo_review_required(p_slot uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT dt.kind::text = 'photo' AND coalesce(lower(coalesce(v.spec -> 'photo_rules', dt.photo_rules) ->> 'review_required') = 'true', false)
  FROM public.document_slots ds JOIN public.document_types dt ON dt.id = ds.doc_type_id
  LEFT JOIN public.document_type_versions v ON v.id = ds.doc_type_version_id
  WHERE ds.id = p_slot
$$;

-- Photo slots of a task that still hold current photos without an accepted decision (the approve gate counts them).
CREATE OR REPLACE FUNCTION doc_photo_qc_open(p_task uuid) RETURNS int
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT count(DISTINCT ds.id)::int FROM public.document_slots ds JOIN public.document_files f ON f.slot_id = ds.id
  WHERE ds.task_id = p_task AND ds.status::text <> 'not_required' AND f.is_current AND f.withdrawn_at IS NULL AND f.qc_status <> 'accepted'
    AND public.doc_photo_review_required(ds.id)
$$;

-- The reviewer decides the photos of one slot. p_decisions = [{file_id, decision: accept|reject, reason}]. A rejection needs a reason.
-- Any rejection returns the task to entry through wf_reject (the reviewer's own rights are checked there) with this slot rejected, so only it reopens
-- for upload; every rejected photo's uploader gets a photo_rejected notification linking to the slot. An accept-only call keeps the slot in review.
CREATE OR REPLACE FUNCTION doc_photo_decide(p_slot uuid, p_version int, p_decisions jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  actor uuid := public.app_actor(); s public.document_slots%ROWTYPE; t public.task_instances%ROWTYPE; d jsonb; f public.document_files%ROWTYPE;
  dec text; why text; acc int := 0; rej int := 0; reasons text := ''; n int; lvl_kind text; u record;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.document_slots WHERE id = p_slot;
  IF NOT FOUND OR s.task_id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  t := public.wf_lock_task(s.task_id, p_version);
  IF s.status::text <> 'in_review' OR t.state NOT IN ('in_review', 'in_approval') THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Photos are decided while the slot is in review.'));
  END IF;
  IF NOT public.doc_photo_review_required(p_slot) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Photo review is not switched on for this placement.'));
  END IF;
  IF p_decisions IS NULL OR jsonb_typeof(p_decisions) <> 'array' OR jsonb_array_length(p_decisions) = 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'No decisions given.'));
  END IF;
  n := public.wf_task_levels(s.task_id);
  lvl_kind := public.wf_kind(n, t.current_level);
  PERFORM public.wf_require_grant(t.region_id, CASE lvl_kind WHEN 'approve' THEN 'approve' ELSE 'view' END::public."PermissionAction");
  PERFORM public.wf_require_actor(s.task_id, lvl_kind, actor);
  FOR d IN SELECT * FROM jsonb_array_elements(p_decisions) LOOP
    dec := d ->> 'decision'; why := nullif(btrim(coalesce(d ->> 'reason', '')), '');
    IF dec NOT IN ('accept', 'reject') THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Decision must be accept or reject.')); END IF;
    IF dec = 'reject' AND why IS NULL THEN PERFORM public.wf_err('note_required'); END IF;
    SELECT * INTO f FROM public.document_files WHERE id = (d ->> 'file_id')::uuid AND slot_id = p_slot AND is_current AND withdrawn_at IS NULL FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A photo does not belong to this slot.')); END IF;
    IF f.qc_status <> 'pending' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A photo already has a decision.')); END IF;
    UPDATE public.document_files SET qc_status = CASE dec WHEN 'accept' THEN 'accepted' ELSE 'rejected' END, qc_reason = why, qc_by = actor, qc_at = now() WHERE id = f.id;
    IF dec = 'accept' THEN acc := acc + 1; ELSE
      rej := rej + 1; reasons := reasons || CASE WHEN reasons = '' THEN '' ELSE '; ' END || why;
      INSERT INTO public.notifications (user_id, channel, kind, title, body, task_id, link)
      VALUES (f.uploaded_by, 'in_app', 'photo_rejected', 'A photo was rejected', public.wf_label(s.task_id) || ': ' || why, s.task_id, '/tasks/' || s.task_id::text || '?slot=' || p_slot::text);
    END IF;
  END LOOP;
  PERFORM public.wf_audit('photo_qc', s.task_id, NULL, jsonb_build_object('slot_id', p_slot, 'accepted', acc, 'rejected', rej), nullif(reasons, ''));
  IF rej > 0 THEN
    PERFORM public.wf_reject(s.task_id, t.version, reasons, jsonb_build_array(jsonb_build_object('slot_id', p_slot, 'reason', reasons)));
  END IF;
  RETURN jsonb_build_object('accepted', acc, 'rejected', rej, 'returned', rej > 0);
END $$;

-- The governed notification types: the 25 existing rows unchanged plus photo_rejected (the uploader of a rejected photo; in-app, email off by default).
CREATE OR REPLACE FUNCTION notif_catalogue() RETURNS jsonb
LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_agg(jsonb_build_object(
           'code', t.code, 'category', t.category, 'label_en', t.label_en, 'label_ar', t.label_ar, 'kind', t.kind,
           'default_recipients', to_jsonb(t.recipients),
           'eligible_roles', CASE WHEN t.admins_only THEN '[]'::jsonb ELSE '"all"'::jsonb END,
           'system_admins_only', t.admins_only, 'mandatory', t.mandatory, 'immediate', t.immediate,
           'default_channels', jsonb_build_object('in_app', true, 'email', t.email)) ORDER BY t.ord)
  FROM (VALUES
    (1,  'task_submitted_review',       'approvals', 'Task submitted for review',            'مهمة مقدَّمة للمراجعة',              'task_assigned',     ARRAY['holder'],                  false, false, false, true),
    (2,  'task_submitted_approval',     'approvals', 'Task waiting for approval',            'مهمة بانتظار الاعتماد',              'task_assigned',     ARRAY['holder'],                  false, false, false, true),
    (3,  'approval_overdue_reminder',   'approvals', 'Approval reminder',                    'تذكير بالاعتماد',                    'approval_due',      ARRAY['holder'],                  false, false, false, true),
    (4,  'approval_overdue_escalation', 'approvals', 'Approval escalated to the Team Lead',  'تصعيد الاعتماد إلى قائد الفريق',     'approval_due',      ARRAY['team_lead'],               false, false, false, true),
    (5,  'no_holder',                   'approvals', 'Level has no holder',                  'مستوى بلا صاحب صلاحية',              'no_holder',         ARRAY['system_admins'],           false, true,  true,  true),
    (6,  'task_rejected',               'tasks',     'Task returned with a note',            'مهمة مُرجعة مع ملاحظة',              'task_rejected',     ARRAY['holder'],                  false, false, false, false),
    (7,  'task_idle',                   'tasks',     'Task idle',                            'مهمة خاملة',                         'idle_task_alert',   ARRAY['team_lead'],               false, false, false, false),
    (8,  'assignee_absent',             'tasks',     'Assignee absent',                      'المكلَّف غائب',                      'absence_alert',     ARRAY['team_lead'],               false, false, false, false),
    (9,  'holder_deactivated',          'tasks',     'Holder deactivated',                   'حساب صاحب الصلاحية معطَّل',          'absence_alert',     ARRAY['team_lead'],               false, false, true,  false),
    (10, 'sla_near_max',                'sla',       'SLA near its maximum',                 'اقتراب SLA من حدّه الأقصى',          'system',            ARRAY['holder'],                  false, false, false, false),
    (11, 'sla_exceeded',                'sla',       'SLA exceeded',                         'تجاوز SLA',                          'system',            ARRAY['holder', 'team_lead'],     false, false, false, false),
    (12, 'batch_upload_pending',        'registers', 'Upload batch waiting for review',      'دفعة رفع بانتظار المراجعة',          'import_batch',      ARRAY['holder'],                  false, false, false, false),
    (13, 'batch_upload_result',         'registers', 'Upload batch decided',                 'تم البتّ في دفعة الرفع',             'import_batch',      ARRAY['affected_user'],           false, false, false, false),
    (14, 'snag_opened',                 'registers', 'Snag opened',                          'فتح ملاحظة جودة',                    'snag_raised',       ARRAY['holder'],                  false, false, false, false),
    (15, 'snag_closed',                 'registers', 'Snag closed',                          'إغلاق ملاحظة جودة',                  'snag_closed',       ARRAY['affected_user'],           false, false, false, false),
    (16, 'pac_blocked_by_snags',        'registers', 'PAC blocked by open snags',            'PAC محجوب بملاحظات مفتوحة',          'snag_review',       ARRAY['team_lead'],               false, false, false, false),
    (17, 'holiday_tentative_reminder',  'system',    'Tentative holiday in 14 days',         'عطلة مبدئية خلال 14 يوماً',          'holiday_tentative', ARRAY['system_admins'],           true,  false, false, false),
    (18, 'structural_freeze_lifted',    'system',    'Structural freeze lifted',             'رفع تجميد التغييرات الهيكلية',       'system',            ARRAY['system_admins'],           true,  false, false, false),
    (19, 'repeated_failed_sign_in',     'security',  'Repeated failed sign-in',              'محاولات دخول فاشلة متكررة',          'security_alert',    ARRAY['system_admins'],           true,  true,  true,  true),
    (20, 'callback_account_mismatch',   'security',  'Sign-in account mismatch',             'عدم تطابق حساب الدخول',              'security_alert',    ARRAY['system_admins'],           true,  true,  true,  true),
    (21, 'audit_integrity_failure',     'security',  'Audit log integrity failure',          'فشل سلامة سجل التدقيق',              'security_alert',    ARRAY['system_admins'],           true,  true,  true,  true),
    (22, 'retention_reduced',           'security',  'Log retention reduced',                'تقليص مدة الاحتفاظ بالسجلات',        'security_alert',    ARRAY['system_admins'],           true,  true,  true,  true),
    (23, 'mfa_exemption_granted',       'security',  'MFA exemption granted',                'منح إعفاء من التحقق الثنائي',        'mfa_exemption',     ARRAY['system_admins'],           true,  true,  true,  true),
    (24, 'mfa_exemption_revoked',       'security',  'MFA exemption revoked',                'إلغاء إعفاء من التحقق الثنائي',      'mfa_exemption',     ARRAY['system_admins'],           true,  true,  true,  true),
    (25, 'admin_override_used',         'security',  'Admin override used',                  'استخدام تجاوز إداري',                'security_alert',    ARRAY['system_admins'],           true,  true,  true,  true),
    (26, 'photo_rejected',              'tasks',     'Photo rejected',                       'صورة مرفوضة',                        'photo_rejected',    ARRAY['affected_user'],           false, false, false, false)
  ) AS t(ord, code, category, label_en, label_ar, kind, recipients, admins_only, mandatory, immediate, email)
$$;

DO $$
BEGIN
  ALTER FUNCTION doc_photo_review_required(uuid) OWNER TO pmis_definer;
  ALTER FUNCTION doc_photo_qc_open(uuid) OWNER TO pmis_definer;
  ALTER FUNCTION doc_photo_decide(uuid, int, jsonb) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION doc_photo_review_required(uuid), doc_photo_qc_open(uuid), doc_photo_decide(uuid, int, jsonb) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION doc_photo_review_required(uuid), doc_photo_qc_open(uuid), doc_photo_decide(uuid, int, jsonb) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION doc_photo_review_required(uuid), doc_photo_qc_open(uuid), doc_photo_decide(uuid, int, jsonb) TO pmis_app;
  END IF;
END $$;
