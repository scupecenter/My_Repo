-- 10500 (C5-6, inbox): the inbox log and the reviewer notification for a staged inbox batch.
--
-- A file staged through intake_stage (1629) leaves two traces:
--   * one inbox_log row per staging call: the file name (when the caller sends one), who sent it, when, how many
--     names were stored, how many the match engine matched, and the counts the staging already returns
--     (already known, already waiting, skipped). Status is stored / partial / rejected, derived from those counts.
--   * one notification per reviewer, through the unified engine (notify_emit, 4919) with kind 'inbox_batch',
--     so personal preferences apply (in-app / email, immediate or daily digest, do-not-disturb) through the
--     existing user gate — no new preference surface: the type is set in the existing personal notification
--     preferences, and the catalogue row below makes it visible in Settings > Notifications.
-- Reviewers are the holders of templates edit for all regions (the same right as the review queue, 1629):
-- System Admins, or a currently valid assignment with an active profile granting templates/edit, all-regions,
-- and the templates module — the same predicate wf_actor_regions uses for that grant. Delegation holders are
-- NOT enumerated here (their grants live in the delegation tables, not in this migration's verified scope);
-- a delegate is told through the delegator's notification only if the delegator is a reviewer. Recorded
-- limitation, not a silent gap.
-- The notification link is the review queue: /admin/settings/data/mapping?tab=review — verified live
-- against App.tsx (route templates/mapping redirects there) and TemplateMapping.tsx (tab=review renders
-- the IntakeReview queue). The body also carries the file name, the kind, the staged count and the batch.
-- The intake_stage change is additive: a 4-argument overload (kind, values, batch, file_name) carries the
-- new logic, and the existing 3-argument form delegates to it with a NULL file name, so every existing
-- caller keeps working and is logged and notified exactly the same way. The return shape is unchanged.
-- The notif_catalogue() VALUES list below is reproduced from migration 0145 as it stands on main, plus the
-- one new row (ord 26). If a kind lands on main before this PR merges, rebase the list first: never let
-- this replacement drop a row another PR added.
-- Data reset coverage (0152): the log is KEEP, like the queue it records — a reset never erases the record
-- of what was staged.
-- Mirror: apps/api/prisma/migrations/10500_inbox_log_notify/migration.sql (kept byte-identical).

-- 1. the log: one row per staging call.
CREATE TABLE inbox_log (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  batch          TEXT NOT NULL CHECK (char_length(batch) BETWEEN 1 AND 80),
  file_name      TEXT CHECK (file_name IS NULL OR char_length(file_name) BETWEEN 1 AND 200),
  kind           TEXT NOT NULL CHECK (kind IN ('site', 'contractor', 'user')),
  sender_id      UUID REFERENCES users (id),
  staged         INTEGER NOT NULL CHECK (staged >= 0),
  already_known  INTEGER NOT NULL CHECK (already_known >= 0),
  already_waiting INTEGER NOT NULL CHECK (already_waiting >= 0),
  skipped        INTEGER NOT NULL CHECK (skipped >= 0),
  matched        INTEGER NOT NULL CHECK (matched >= 0),
  status         TEXT NOT NULL CHECK (status IN ('stored', 'partial', 'rejected')),
  created_at     TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE INDEX inbox_log_created_idx ON inbox_log (created_at DESC);
CREATE INDEX inbox_log_batch_idx ON inbox_log (batch);
CREATE INDEX inbox_log_sender_idx ON inbox_log (sender_id, created_at DESC);
CREATE INDEX inbox_log_status_idx ON inbox_log (status, created_at DESC);
COMMENT ON TABLE inbox_log IS 'C5-6: one row per inbox staging call — file name, sender, when, how many names were stored and matched. Written only by intake_stage. Decided rows stay; nothing is ever deleted.';

ALTER TABLE inbox_log ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_definer ON inbox_log FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE ON inbox_log TO pmis_definer;

-- 2. the reviewer set: holders of templates/edit for all regions (wf_actor_regions, same predicate).
CREATE OR REPLACE FUNCTION inbox_reviewer_ids() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT DISTINCT u.id FROM public.users u
  WHERE u.status = 'active' AND u.deleted_at IS NULL AND NOT u.is_break_glass
    AND (public.app_user_is_system_admin(u.id)
      OR EXISTS (
        SELECT 1 FROM public.user_role_assignments ua
        WHERE ua.user_id = u.id AND ua.valid_from <= now() AND (ua.valid_to IS NULL OR ua.valid_to > now())
          AND ua.all_regions
          AND (ua.all_modules OR EXISTS (SELECT 1 FROM public.user_role_assignment_modules m
                                         WHERE m.assignment_id = ua.id AND m.module_key = 'templates'))
          AND EXISTS (SELECT 1 FROM public.user_role_assignment_profiles ap
                      JOIN public.permission_profiles pp ON pp.id = ap.profile_id AND pp.is_active
                      JOIN public.permission_grants g ON g.profile_id = pp.id AND g.module_key = 'templates' AND g.action = 'edit'
                      WHERE ap.assignment_id = ua.id)))
$$;

-- 3. the notification: one per reviewer, through the unified engine. Dedupe 'title' (the title carries the
-- batch, so the same batch is notified once). Returns how many reviewers were told.
CREATE OR REPLACE FUNCTION inbox_notify_reviewers(p_batch text, p_kind text, p_staged integer, p_file_name text DEFAULT NULL, p_link text DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n integer := 0; title text;
BEGIN
  IF p_staged IS NULL OR p_staged <= 0 THEN RETURN 0; END IF;
  title := 'Inbox batch staged: ' || p_batch || CASE WHEN p_file_name IS NOT NULL AND btrim(p_file_name) <> '' THEN ' (' || left(p_file_name, 80) || ')' ELSE '' END;
  n := public.notify_emit(ARRAY(SELECT public.inbox_reviewer_ids()), 'inbox_batch', title,
    format('A new inbox batch (%s) staged %s names for review. Batch: %s.', p_kind, p_staged, p_batch),
    p_link, NULL, NULL, 'templates', 'title', NULL);
  RETURN n;
END $$;

-- 4. the log reader: filters by sender (id, display name or email), date range, kind and status.
-- Requires the same right as the review queue (templates edit). Each row carries its sender and its batch,
-- so the UI can link it to the staged names in the queue.
CREATE OR REPLACE FUNCTION inbox_log_list(p_sender text DEFAULT NULL, p_from timestamptz DEFAULT NULL, p_to timestamptz DEFAULT NULL,
                                          p_kind text DEFAULT NULL, p_status text DEFAULT NULL, p_limit integer DEFAULT 100) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE lim int := least(greatest(coalesce(p_limit, 100), 1), 500); items jsonb; counts jsonb;
BEGIN
  IF public.app_actor() IS NULL OR NOT public.app_can('templates', 'edit') THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'The inbox log needs templates edit for all regions (System Admin or a delegate).'));
  END IF;
  IF p_kind IS NOT NULL AND p_kind NOT IN ('site', 'contractor', 'user') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/kind', 'invalid', 'kind is site, contractor or user.'))));
  END IF;
  IF p_status IS NOT NULL AND p_status NOT IN ('stored', 'partial', 'rejected') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/status', 'invalid', 'status is stored, partial or rejected.'))));
  END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.created_at DESC, q.id), '[]'::jsonb) INTO items FROM (
    SELECT l.id, l.batch, l.file_name, l.kind, l.sender_id::text AS sender_id, u.display_name AS sender_name, u.email AS sender_email,
      l.staged, l.already_known, l.already_waiting, l.skipped, l.matched, l.status, l.created_at
    FROM public.inbox_log l LEFT JOIN public.users u ON u.id = l.sender_id
    WHERE (p_sender IS NULL OR l.sender_id::text = p_sender OR u.display_name ILIKE '%' || p_sender || '%' OR u.email ILIKE '%' || p_sender || '%')
      AND (p_from IS NULL OR l.created_at >= p_from)
      AND (p_to IS NULL OR l.created_at <= p_to)
      AND (p_kind IS NULL OR l.kind = p_kind)
      AND (p_status IS NULL OR l.status = p_status)
    ORDER BY l.created_at DESC, l.id LIMIT lim) q;
  SELECT coalesce(jsonb_object_agg(c.status, c.n), '{}'::jsonb) INTO counts FROM (
    SELECT l.status, count(*) AS n FROM public.inbox_log l LEFT JOIN public.users u ON u.id = l.sender_id
    WHERE (p_sender IS NULL OR l.sender_id::text = p_sender OR u.display_name ILIKE '%' || p_sender || '%' OR u.email ILIKE '%' || p_sender || '%')
      AND (p_from IS NULL OR l.created_at >= p_from)
      AND (p_to IS NULL OR l.created_at <= p_to)
      AND (p_kind IS NULL OR l.kind = p_kind)
      AND (p_status IS NULL OR l.status = p_status)
    GROUP BY l.status) c;
  RETURN jsonb_build_object('items', items, 'counts', counts);
END $$;

-- 5. the catalogue row for the new kind (0145, reproduced with the one new row; see the header note).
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
    (26, 'inbox_batch_staged',      'registers', 'Inbox batch staged for review',  'دفعة واردة بانتظار المراجعة',   'inbox_batch',       ARRAY['holder'],                  false, false, true,  false)
  ) AS t(ord, code, category, label_en, label_ar, kind, recipients, admins_only, mandatory, immediate, email)
$$;

-- 6. intake_stage with a file name (4 arguments), and the existing 3-argument form delegating to it.
-- The body is migration 1629 unchanged except for the matched counter, the inbox_log row and the
-- reviewer notification at the end; the return shape is unchanged.
CREATE OR REPLACE FUNCTION intake_stage(p_kind text, p_values jsonb, p_batch text DEFAULT NULL, p_file_name text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); errs jsonb := '[]'::jsonb; b text := left(coalesce(nullif(btrim(p_batch), ''), 'batch ' || to_char(now(), 'YYYY-MM-DD HH24:MI')), 80);
  e jsonb; v text; src text; nv text; m jsonb; top jsonb; staged int := 0; known int := 0; dup int := 0; skipped int := 0; sel boolean;
  matched int := 0; logid uuid; notified int := 0;
BEGIN
  IF actor IS NULL OR NOT public.app_can('templates', 'edit') THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'The data intake queue needs templates edit for all regions (System Admin or a delegate).'));
  END IF;
  IF p_kind IS NULL OR p_kind NOT IN ('site', 'contractor', 'user') THEN errs := errs || public.reg_err_item('/kind', 'invalid', 'kind is site, contractor or user.'); END IF;
  IF p_values IS NULL OR jsonb_typeof(p_values) <> 'array' OR jsonb_array_length(p_values) NOT BETWEEN 1 AND 500 THEN
    errs := errs || public.reg_err_item('/values', 'invalid', 'A list of 1 to 500 names.');
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  FOR e IN SELECT x FROM jsonb_array_elements(p_values) AS x LOOP
    v := btrim(CASE WHEN jsonb_typeof(e) = 'string' THEN e #>> '{}' ELSE e ->> 'value' END);
    src := CASE WHEN jsonb_typeof(e) = 'object' THEN left(e ->> 'source', 200) END;
    nv := public.alias_norm(v);
    IF v IS NULL OR nv = '' OR char_length(v) > 200 THEN skipped := skipped + 1; CONTINUE; END IF;
    IF EXISTS (SELECT 1 FROM public.intake_staged s WHERE s.kind = p_kind AND s.value_norm = nv AND s.status = 'pending') THEN dup := dup + 1; CONTINUE; END IF;
    m := public.data_match(p_kind, v, 5);
    top := m -> 'candidates' -> 0;
    IF m ->> 'decision' = 'match' AND top ->> 'reason' IN ('code', 'alias') THEN known := known + 1; CONTINUE; END IF;
    sel := m ->> 'decision' = 'match';
    IF sel THEN matched := matched + 1; END IF;
    INSERT INTO public.intake_staged (batch, kind, value, value_norm, source, decision, top_score, candidates, preselected, created_by)
    VALUES (b, p_kind, left(v, 200), nv, src, m ->> 'decision', (top ->> 'score')::int, m -> 'candidates', sel, actor);
    staged := staged + 1;
  END LOOP;
  PERFORM public.log_audit_write('intake.stage', 'intake_batch', b, NULL,
    jsonb_build_object('kind', p_kind, 'staged', staged, 'already_known', known, 'already_waiting', dup, 'skipped', skipped), 'stage names for review');
  -- C5-6: the inbox log row for this staging call, then the reviewer notification (only when names were stored).
  INSERT INTO public.inbox_log (batch, file_name, kind, sender_id, staged, already_known, already_waiting, skipped, matched, status)
  VALUES (b, left(nullif(btrim(p_file_name), ''), 200), p_kind, actor, staged, known, dup, skipped, matched,
    CASE WHEN staged = 0 THEN 'rejected' WHEN skipped > 0 OR dup > 0 THEN 'partial' ELSE 'stored' END)
  RETURNING id INTO logid;
  IF staged > 0 THEN
    notified := public.inbox_notify_reviewers(b, p_kind, staged, nullif(btrim(p_file_name), ''), '/admin/settings/data/mapping?tab=review');
    PERFORM public.log_audit_write('inbox.notify', 'inbox_log', logid::text, NULL,
      jsonb_build_object('batch', b, 'kind', p_kind, 'staged', staged, 'notified', notified), 'notify reviewers of a staged inbox batch');
  END IF;
  RETURN jsonb_build_object('batch', b, 'staged', staged, 'already_known', known, 'already_waiting', dup, 'skipped', skipped);
END $$;

CREATE OR REPLACE FUNCTION intake_stage(p_kind text, p_values jsonb, p_batch text DEFAULT NULL) RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.intake_stage(p_kind, p_values, p_batch, NULL::text)
$$;

-- 7. Data reset coverage (0152): the log is KEEP, like the queue it records.
DO $$
DECLARE def text; anchor text := '''ui_assets'''; hits int;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''inbox_log''' IN def) = 0 THEN
    hits := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    IF hits <> 1 THEN RAISE EXCEPTION 'data_reset_plan: expected one ui_assets row to patch, found %', hits; END IF;
    def := replace(def, anchor, anchor || ', ''inbox_log''');
    EXECUTE def;
  END IF;
END $$;
GRANT SELECT, UPDATE ON public.inbox_log TO pmis_reset_owner;

-- 8. Grants: the door convention, nothing wider (1629 pattern).
GRANT SELECT ON users, user_role_assignments, user_role_assignment_modules, user_role_assignment_profiles, permission_profiles, permission_grants TO pmis_definer;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['inbox_reviewer_ids()', 'inbox_notify_reviewers(text,text,integer,text,text)',
    'inbox_log_list(text,timestamptz,timestamptz,text,text,integer)',
    'intake_stage(text,jsonb,text,text)', 'intake_stage(text,jsonb,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON inbox_log FROM pmis_app;
    GRANT EXECUTE ON FUNCTION inbox_log_list(text,timestamptz,timestamptz,text,text,integer),
      intake_stage(text,jsonb,text,text), intake_stage(text,jsonb,text) TO pmis_app;
  END IF;
END $$;
