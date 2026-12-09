-- 9554 (P3, columns-and-direct-edit plan 2026-11-25, notify holders): who downloaded which template version, and a notice when a newer
--   version is issued. template_downloads records the latest download of a template per user (the door template_download_mark is called by
--   every template download route). When tpl_sync issues a new version, every holder of an older version hears once per version
--   (kind template_changed, the same kind and title as the scheduled template_change_notify, dedupe 'title' so a user is never told twice).
--   notif_catalogue gains the row for the kind (26); data_reset_plan classifies the new table (the reset refuses a table without a decision).

CREATE TABLE public.template_downloads (
  template_id text NOT NULL REFERENCES public.template_definitions (template_id) ON DELETE CASCADE ON UPDATE CASCADE,
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE ON UPDATE CASCADE,
  version integer NOT NULL,
  downloaded_at timestamptz NOT NULL DEFAULT now(),
  notified_version integer,
  PRIMARY KEY (template_id, user_id)
);
COMMENT ON TABLE public.template_downloads IS '9554: the latest template version each user downloaded; notified_version is the newest version they were told about.';

-- Row-level security: on and forced. The app roles have no direct right on this table (app_grants.sql): the doors (owner pmis_definer)
-- read and write it, and the reset owner bypasses row security by role. Definer-only policy.
ALTER TABLE public.template_downloads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.template_downloads FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_definer ON public.template_downloads;
CREATE POLICY rls_definer ON public.template_downloads FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.template_downloads TO pmis_definer;

-- The door: the caller marks their own download (the download routes call it after the file is built).
CREATE OR REPLACE FUNCTION template_download_mark(p_template text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.idm_self_actor(); v integer;
BEGIN
  SELECT d.current_version INTO v FROM public.template_definitions d WHERE d.template_id = p_template AND d.is_active;
  IF NOT FOUND THEN RETURN; END IF;
  INSERT INTO public.template_downloads (template_id, user_id, version) VALUES (p_template, a, v)
  ON CONFLICT (template_id, user_id) DO UPDATE SET version = EXCLUDED.version, downloaded_at = now();
END $$;
ALTER FUNCTION template_download_mark(text) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION template_download_mark(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION template_download_mark(text) TO pmis_definer, pmis_app;

CREATE OR REPLACE FUNCTION tpl_sync(p_template text, p_reason text DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE d public.template_definitions%ROWTYPE; cols jsonb; h text; cs text; cur public.template_versions%ROWTYPE; fsv integer; nv integer; why text; holder record;
BEGIN
  SELECT * INTO d FROM public.template_definitions WHERE template_id = p_template;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF d.kind = 'register' THEN
    cols := public.tpl_columns(d.register_key); h := public.tpl_field_hash(cols); cs := public.tpl_header_checksum(cols); why := 'register fields changed';
  ELSIF d.kind = 'stream' THEN
    cols := public.tpl_stream_columns(d.stream_code); h := public.tpl_field_hash(cols); cs := public.tpl_header_checksum(cols); why := 'stream tasks or fields changed';
  ELSIF d.kind = 'sites' THEN
    cols := public.tpl_sites_columns(); h := public.tpl_field_hash(cols); cs := public.tpl_header_checksum(cols); why := 'site template columns or lists changed';
  ELSIF d.kind = 'list_values' THEN
    cols := public.tpl_list_values_columns(); h := public.tpl_field_hash(cols); cs := public.tpl_header_checksum(cols); why := 'list values template changed';
  ELSIF d.kind = 'holidays' THEN
    cols := public.tpl_holidays_columns(); h := public.tpl_field_hash(cols); cs := public.tpl_header_checksum(cols); why := 'holidays template changed';
  ELSE
    cols := public.tpl_master_parts(); h := public.tpl_master_hash(cols); cs := public.tpl_master_checksum(cols); why := 'Master columns, tasks or register fields changed';
  END IF;
  SELECT version INTO fsv FROM public.field_set_versions WHERE entity_type::text = d.custom_entity;
  SELECT * INTO cur FROM public.template_versions WHERE template_def_id = d.id AND is_current;
  -- nothing changed (the usual case): no lock is taken, so the saves of other screens never wait for this check
  IF FOUND AND cur.field_set_hash IS NOT DISTINCT FROM h THEN RETURN cur.version; END IF;
  SELECT * INTO d FROM public.template_definitions WHERE id = d.id FOR UPDATE;
  SELECT * INTO cur FROM public.template_versions WHERE template_def_id = d.id AND is_current;
  IF NOT FOUND THEN
    INSERT INTO public.template_versions (template_def_id, version, header_checksum, field_set_version, columns, is_current, field_set_hash, reason)
    VALUES (d.id, 1, cs, coalesce(fsv, 1), cols, true, h, coalesce(p_reason, 'first version'));
    UPDATE public.template_definitions SET current_version = 1, updated_at = now() WHERE id = d.id;
    RETURN 1;
  END IF;
  IF cur.field_set_hash IS DISTINCT FROM h THEN
    nv := cur.version + 1;
    UPDATE public.template_versions SET is_current = false, retired_at = now() WHERE id = cur.id;
    INSERT INTO public.template_versions (template_def_id, version, header_checksum, field_set_version, columns, is_current, field_set_hash, reason, published_by)
    VALUES (d.id, nv, cs, coalesce(fsv, 1), cols, true, h, coalesce(p_reason, why), public.app_actor());
    UPDATE public.template_definitions SET current_version = nv, updated_at = now() WHERE id = d.id;
    INSERT INTO public.audit_log (action, entity_type, entity_id, before, after, reason, actor_id)
    VALUES ('template_version_issued', 'template', p_template, jsonb_build_object('version', cur.version, 'field_set_hash', cur.field_set_hash),
            jsonb_build_object('version', nv, 'field_set_hash', h, 'columns', jsonb_array_length(cols)), coalesce(p_reason, why), public.app_actor());
    -- 9554: the holders of an older file hear about the new version, once per version.
    FOR holder IN SELECT user_id, version FROM public.template_downloads WHERE template_id = p_template AND version < nv AND (notified_version IS NULL OR notified_version < nv) LOOP
      PERFORM public.notify_one(holder.user_id, 'template_changed', 'Template ' || p_template || ' is now v' || nv::text,
        'The copy you downloaded is v' || holder.version::text || '. Download the new version before you fill it.', '/templates', NULL, NULL, NULL, 'title');
    END LOOP;
    UPDATE public.template_downloads SET notified_version = nv WHERE template_id = p_template AND version < nv AND (notified_version IS NULL OR notified_version < nv);
    RETURN nv;
  END IF;
  RETURN cur.version;
END $$;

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
    (26, 'template_old_version',        'registers', 'Template you hold has a new version',    'صدرت نسخة أحدث من القالب الذي بحوزتك',   'template_changed',  ARRAY['affected_user'],           false, false, false, false)
  ) AS t(ord, code, category, label_en, label_ar, kind, recipients, admins_only, mandatory, immediate, email)
$$;

-- Data reset coverage (0152): the download registry is deleted with the notifications part. data_reset_plan() and the delete order of
-- data_reset_core() are patched in place and idempotently (0361 pattern), never redefined from an old base.
DO $$
DECLARE def text;
  marker text := '(''notifications'', ''delete'', ''notifications'', ''ARRAY[''''notifications'''']''),';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''template_downloads''' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN
      RAISE EXCEPTION 'data_reset_plan: the notifications row was not found'; END IF;
    def := replace(def, marker, marker
      || E'\n    (''template_downloads'', ''delete'', ''notifications'', ''ARRAY[''''notifications'''']''),');
    EXECUTE def;
  END IF;
END $$;

-- The delete order of data_reset_core lists every table that loses rows once, children before parents: template_downloads points only at kept
-- tables (template_definitions, users), so it goes with the inbox tables. Only the overload with the table list carries the anchor.
DO $$
DECLARE r record; def text; found boolean := false;
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position('''template_downloads''' IN def) > 0 THEN
      found := true;
    ELSIF position('''snag_photos'', ''notifications'', ''watches'',' IN def) > 0 THEN
      def := replace(def, '''snag_photos'', ''notifications'', ''watches'',',
        '''snag_photos'', ''notifications'', ''template_downloads'', ''watches'',');
      EXECUTE def;
      found := true;
    END IF;
  END LOOP;
  IF NOT found THEN
    RAISE EXCEPTION 'data_reset_core: the delete-order anchor was not found'; END IF;
END $$;

-- DELETE table: SELECT + DELETE for the reset role.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    GRANT SELECT, DELETE ON public.template_downloads TO pmis_reset_owner;
  END IF;
END $$;
