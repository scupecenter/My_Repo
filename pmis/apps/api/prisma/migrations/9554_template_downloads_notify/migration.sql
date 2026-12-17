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
DECLARE d public.template_definitions%ROWTYPE; cols jsonb; h text; cs text; cur public.template_versions%ROWTYPE; fsv integer; nv integer; why text;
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
    -- 9554 + trust item 12: queue one notice per holder per published version (unique row = never twice), honouring the
    -- flexible setting templates.holder_notify (enabled / mandatory / channels / grouping, per-template override).
    -- Immediate grouping flushes now; digest grouping leaves rows due later for template_holder_notify_flush().
    DECLARE cfg jsonb := public.template_holder_notify_cfg(p_template);
    BEGIN
      IF coalesce((cfg ->> 'enabled')::boolean, true) THEN
        INSERT INTO public.template_holder_notify_queue (template_id, user_id, version, held_version, channels, mandatory, due_at)
        SELECT p_template, td.user_id, nv, td.version,
               ARRAY(SELECT jsonb_array_elements_text(cfg -> 'channels')),
               coalesce((cfg ->> 'mandatory')::boolean, false),
               CASE WHEN cfg ->> 'grouping' = 'digest'
                    THEN now() + make_interval(hours => coalesce((cfg ->> 'digest_hours')::integer, 24))
                    ELSE now() END
          FROM public.template_downloads td
         WHERE td.template_id = p_template AND td.version < nv AND (td.notified_version IS NULL OR td.notified_version < nv)
        ON CONFLICT (template_id, user_id, version) DO NOTHING;
        UPDATE public.template_downloads SET notified_version = nv WHERE template_id = p_template AND version < nv AND (notified_version IS NULL OR notified_version < nv);
        PERFORM public.template_holder_notify_flush(now());
      END IF;
    END;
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


-- ---------------------------------------------------------------------------------------------------------------------
-- Trust item 12: flexible holder-notice settings, queue (grouping) and central dispatch. One queue row per
-- (template, holder, version) is the once-only guarantee; dispatch goes through the central notifications unit
-- (notify_one for in_app, an email-channel row for email, both subject to the central gates unless mandatory).
-- ---------------------------------------------------------------------------------------------------------------------
CREATE TABLE public.template_holder_notify_queue (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  template_id text NOT NULL REFERENCES public.template_definitions (template_id) ON DELETE CASCADE ON UPDATE CASCADE,
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE ON UPDATE CASCADE,
  version integer NOT NULL,
  held_version integer NOT NULL,
  channels text[] NOT NULL DEFAULT ARRAY['in_app'],
  mandatory boolean NOT NULL DEFAULT false,
  due_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (template_id, user_id, version),
  CHECK (channels <@ ARRAY['in_app', 'email'] AND cardinality(channels) >= 1)
);
COMMENT ON TABLE public.template_holder_notify_queue IS '9554/item12: one queued holder notice per template version; digest rows wait for due_at, sent_at is set once by the flush.';
ALTER TABLE public.template_holder_notify_queue ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.template_holder_notify_queue FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_definer ON public.template_holder_notify_queue;
CREATE POLICY rls_definer ON public.template_holder_notify_queue FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.template_holder_notify_queue TO pmis_definer;

CREATE OR REPLACE FUNCTION template_holder_notify_seed() RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('enabled', true, 'mandatory', false, 'channels', jsonb_build_array('in_app'),
                            'grouping', 'immediate', 'digest_hours', 24, 'overrides', '{}'::jsonb)
$$;

CREATE OR REPLACE FUNCTION template_holder_notify_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'template holder notify: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'templates.holder_notify';
  RETURN public.template_holder_notify_seed() || coalesce(s.value -> 'config', '{}'::jsonb)
      || jsonb_build_object('version', coalesce((s.value ->> 'version')::integer, 0));
END $$;

-- Effective config for one template: seed <- stored config <- per-template override (override wins, field by field).
CREATE OR REPLACE FUNCTION template_holder_notify_cfg(p_template text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.template_holder_notify_seed()
      || coalesce((SELECT s.value -> 'config' FROM public.settings s WHERE s.key = 'templates.holder_notify'), '{}'::jsonb)
      || coalesce((SELECT s.value -> 'config' -> 'overrides' -> p_template FROM public.settings s WHERE s.key = 'templates.holder_notify'), '{}'::jsonb)
$$;

CREATE OR REPLACE FUNCTION admin_set_template_holder_notify(p_body jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; errs jsonb := '[]'::jsonb; k text; iv integer; res jsonb; ov jsonb; okv text;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('templates.holder_notify', jsonb_build_object('config', public.template_holder_notify_seed(), 'version', 0),
          'Item 12: holder notice on template publish - enabled, mandatory, channels, grouping (immediate/digest), per-template overrides (migration 9554).', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'templates.holder_notify' FOR UPDATE;
  cur := public.template_holder_notify_json();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'An object.')));
  END IF;
  FOR k IN SELECT jsonb_object_keys(p_body) LOOP
    IF k NOT IN ('enabled', 'mandatory', 'channels', 'grouping', 'digest_hours', 'overrides') THEN
      errs := errs || public.reg_err_item('/' || k, 'unknown_key', 'Unknown key.');
    END IF;
  END LOOP;
  FOREACH k IN ARRAY ARRAY['enabled', 'mandatory'] LOOP
    IF p_body ? k AND jsonb_typeof(p_body -> k) IS DISTINCT FROM 'boolean' THEN
      errs := errs || public.reg_err_item('/' || k, 'invalid', 'true or false.');
    END IF;
  END LOOP;
  IF p_body ? 'channels' AND (jsonb_typeof(p_body -> 'channels') IS DISTINCT FROM 'array'
      OR jsonb_array_length(p_body -> 'channels') NOT BETWEEN 1 AND 2
      OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(p_body -> 'channels') c WHERE c NOT IN ('in_app', 'email'))) THEN
    errs := errs || public.reg_err_item('/channels', 'invalid', 'A non-empty list drawn from in_app, email.');
  END IF;
  IF p_body ? 'grouping' AND coalesce(p_body ->> 'grouping', '') NOT IN ('immediate', 'digest') THEN
    errs := errs || public.reg_err_item('/grouping', 'invalid', 'immediate or digest.');
  END IF;
  IF p_body ? 'digest_hours' AND ((p_body ->> 'digest_hours') !~ '^[0-9]{1,3}$' OR (p_body ->> 'digest_hours')::integer NOT BETWEEN 1 AND 168) THEN
    errs := errs || public.reg_err_item('/digest_hours', 'out_of_range', 'Whole hours from 1 to 168.');
  END IF;
  IF p_body ? 'overrides' THEN
    IF jsonb_typeof(p_body -> 'overrides') IS DISTINCT FROM 'object' THEN
      errs := errs || public.reg_err_item('/overrides', 'invalid', 'An object keyed by template id.');
    ELSE
      FOR okv, ov IN SELECT key, value FROM jsonb_each(p_body -> 'overrides') LOOP
        IF jsonb_typeof(ov) IS DISTINCT FROM 'object'
           OR EXISTS (SELECT 1 FROM jsonb_object_keys(ov) x WHERE x NOT IN ('enabled', 'mandatory', 'channels', 'grouping', 'digest_hours'))
           OR (ov ? 'grouping' AND coalesce(ov ->> 'grouping', '') NOT IN ('immediate', 'digest'))
           OR (ov ? 'channels' AND (jsonb_typeof(ov -> 'channels') IS DISTINCT FROM 'array' OR jsonb_array_length(ov -> 'channels') NOT BETWEEN 1 AND 2
               OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(ov -> 'channels') c WHERE c NOT IN ('in_app', 'email')))) THEN
          errs := errs || public.reg_err_item('/overrides/' || okv, 'invalid', 'A partial holder-notice config for that template.');
        END IF;
      END LOOP;
    END IF;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  SELECT coalesce((value ->> 'version')::integer, 0) INTO iv FROM public.settings WHERE key = 'templates.holder_notify';
  UPDATE public.settings
     SET value = jsonb_build_object('config', (cur - 'version') || p_body, 'version', iv + 1),
         updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'templates.holder_notify';
  res := public.template_holder_notify_json();
  PERFORM public.log_audit_write('template_holder_notify_update', 'setting', 'templates.holder_notify',
    cur - 'version', res - 'version', btrim(p_reason));
  RETURN res;
END $$;

CREATE TRIGGER b_settings_tplnotify_insert BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'templates.holder_notify') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_tplnotify_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'templates.holder_notify' OR NEW.key = 'templates.holder_notify') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_tplnotify_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'templates.holder_notify') EXECUTE FUNCTION settings_guarded_keys();

-- Mandatory notices are not silenced by personal prefs / quiet time: the flush raises a transaction-local flag and
-- the two central gates learn it (patched in place, asserted, idempotent - the 582 anchors).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.notifications_user_gate()'::regprocedure);
  IF position('template_notify_mandatory' IN def) = 0 THEN
    IF position('IF public.notif_kind_mandatory(NEW.kind) THEN RETURN NEW; END IF;' IN def) = 0 THEN
      RAISE EXCEPTION 'notifications_user_gate: mandatory anchor not found'; END IF;
    EXECUTE replace(def, 'IF public.notif_kind_mandatory(NEW.kind) THEN RETURN NEW; END IF;',
      'IF public.notif_kind_mandatory(NEW.kind) THEN RETURN NEW; END IF;'
      || ' IF NEW.kind = ''template_changed'' AND coalesce(current_setting(''app.template_notify_mandatory'', true), ''x'') = ''1'' THEN RETURN NEW; END IF;');
  END IF;
  def := pg_get_functiondef('public.notif_user_mail_blocked(uuid,text,text,text)'::regprocedure);
  IF position('template_notify_mandatory' IN def) = 0 THEN
    IF position('IF public.notif_kind_mandatory(p_kind)' IN def) = 0 THEN
      RAISE EXCEPTION 'notif_user_mail_blocked: mandatory anchor not found'; END IF;
    EXECUTE replace(def, 'IF public.notif_kind_mandatory(p_kind)',
      'IF (p_kind = ''template_changed'' AND coalesce(current_setting(''app.template_notify_mandatory'', true), ''x'') = ''1'') OR public.notif_kind_mandatory(p_kind)');
  END IF;
END $$;

-- Dispatch every due queued row, grouped per holder into ONE central notice (digest), once: sent_at is stamped in
-- the same statement set, rows are locked SKIP LOCKED so a concurrent flush never sends the same row twice.
CREATE OR REPLACE FUNCTION template_holder_notify_flush(p_now timestamptz DEFAULT now()) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE grp record; v_title text; v_body text; n integer := 0;
BEGIN
  FOR grp IN
    SELECT q.user_id, array_agg(q.id) AS ids, count(*)::integer AS cnt,
           bool_or(q.mandatory) AS mandatory,
           bool_or('in_app' = ANY (q.channels)) AS want_in_app,
           bool_or('email' = ANY (q.channels)) AS want_email,
           (array_agg(q.template_id ORDER BY q.template_id))[1] AS first_template,
           (array_agg(q.version ORDER BY q.template_id))[1] AS first_version,
           (array_agg(q.held_version ORDER BY q.template_id))[1] AS first_held,
           string_agg(q.template_id || ' v' || q.version::text || ' (you hold v' || q.held_version::text || ')', ', ' ORDER BY q.template_id) AS listing
      FROM public.template_holder_notify_queue q
     WHERE q.sent_at IS NULL AND q.due_at <= p_now
     GROUP BY q.user_id
  LOOP
    PERFORM 1 FROM public.template_holder_notify_queue q WHERE q.id = ANY (grp.ids) AND q.sent_at IS NULL FOR UPDATE SKIP LOCKED;
    IF NOT EXISTS (SELECT 1 FROM public.template_holder_notify_queue q WHERE q.id = ANY (grp.ids) AND q.sent_at IS NULL) THEN CONTINUE; END IF;
    IF grp.cnt = 1 THEN
      v_title := 'Template ' || grp.first_template || ' is now v' || grp.first_version::text;
      v_body := 'The copy you downloaded is v' || grp.first_held::text || '. Download the new version before you fill it.';
    ELSE
      v_title := 'Templates you hold have new versions (' || grp.cnt::text || ')';
      v_body := 'New versions were published: ' || grp.listing || '. Download the new versions before you fill them.';
    END IF;
    PERFORM set_config('app.template_notify_mandatory', CASE WHEN grp.mandatory THEN '1' ELSE '0' END, true);
    IF grp.want_in_app THEN
      PERFORM public.notify_one(grp.user_id, 'template_changed', v_title, v_body, '/templates', NULL, NULL, NULL, 'title');
    END IF;
    IF grp.want_email THEN
      INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
      SELECT grp.user_id, 'email', 'template_changed', v_title, v_body, '/templates'
       WHERE NOT EXISTS (SELECT 1 FROM public.notifications x
                          WHERE x.user_id = grp.user_id AND x.channel = 'email' AND x.kind = 'template_changed' AND x.title = v_title);
    END IF;
    PERFORM set_config('app.template_notify_mandatory', '0', true);
    UPDATE public.template_holder_notify_queue SET sent_at = p_now WHERE id = ANY (grp.ids) AND sent_at IS NULL;
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['template_holder_notify_seed()', 'template_holder_notify_json()', 'template_holder_notify_cfg(text)',
                           'admin_set_template_holder_notify(jsonb,text,integer)', 'template_holder_notify_flush(timestamptz)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION template_holder_notify_json(), admin_set_template_holder_notify(jsonb, text, integer),
      template_holder_notify_flush(timestamptz) TO pmis_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    GRANT SELECT, DELETE ON public.template_holder_notify_queue TO pmis_reset_owner;
  END IF;
END $$;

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
      || E'\n    (''template_downloads'', ''delete'', ''notifications'', ''ARRAY[''''notifications'''']''),'
      || E'\n    (''template_holder_notify_queue'', ''delete'', ''notifications'', ''ARRAY[''''notifications'''']''),');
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
