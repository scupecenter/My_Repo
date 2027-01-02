-- 202701021426_m365_gap_report (contract 0.15.10601): the Microsoft 365 gap report (REP2-F1, K-5).
-- Mirror: db/sql/202701021426_m365_gap_report.sql (kept byte-identical).
--
-- The M365 integration on main is the Entra preset (migration 8109, setting security.m365_sso, off by default; activation
-- waits for the Entra app-registration data), the merged SSO stack (migrations 9632-9634, doors /settings/sso and
-- /settings/m365-sso, web page settings/SsoSettings.tsx reading and writing the live preset) and the SharePoint/OneDrive
-- files doors (migration 99966, live Graph status/test). The former stand-in-page gap is therefore closed and is not
-- seeded: the sign-in stand-in routes exist only in the development sign-in mode, never in a production build. There
-- was no report that named the remaining gaps item by item. This migration builds it:
--   1. Table m365_gap_items: the gap catalogue (key, area, bilingual title/detail, severity, how it is detected, the
--      carrier that closes it, workflow status). Seeded with 7 rows read off the M365 spec and the live main state (rechecked 2027-01-01):
--      6 open gaps and the SSO-carrier row already resolved, because that carrier is merged on main (migrations 9632-9634).
--      A gap is an execution item linked to its carrier (carrier_ref), not a free-text note.
--   2. m365_gap_report_json(): the report. For setting-detected gaps the `detected` flag is computed LIVE from
--      security.m365_sso (and from this report's own setting for the cadence gap), so the report never goes stale; for
--      manual gaps it is the workflow status. Summary counts ride along.
--   3. m365_gap_item_set(key, status, note, reason): the status workflow (open / investigating / resolved, reopening
--      allowed), settings-edit right, reason, audited. Reopening a gap notifies the System Admins when the setting says so.
--   4. Setting m365.gap_report (enabled, review_cadence_days default 30, notify_on_new_gap): reader
--      m365_gap_report_settings_json() and audited setter admin_set_m365_gap_report (settings-edit right, reason,
--      If-Match version, step-up in the service). The cadence gap (G8) is detected from this setting itself.
-- Row-level security mirrors the reference tables (9152 pattern): on and forced; sham_app has no direct right on the
-- table, the doors are the only way in. The read policy names only the definer/reset owner roles and its predicate
-- repeats that role guard (both spellings, so it holds before and after the 8853 rename sweep) plus the seeding
-- guard; it is never an unconditional predicate, and neither sham_app nor PUBLIC has any policy on the table, so the
-- blanket app_grants table grant alone cannot read or write a row. Data reset: KEEP (reference catalogue + workflow state), patched into
-- data_reset_plan() in place (0361 pattern). Additive, SAFE TO REPEAT.

CREATE TABLE IF NOT EXISTS m365_gap_items (
  key              text PRIMARY KEY CHECK (key ~ '^[a-z][a-z0-9_]{0,60}$'),
  area             text NOT NULL CHECK (area IN ('sso', 'scim', 'integration', 'report')),
  title_en         text NOT NULL CHECK (char_length(title_en) BETWEEN 1 AND 200),
  title_ar         text NOT NULL CHECK (char_length(title_ar) BETWEEN 1 AND 200),
  detail_en        text NOT NULL CHECK (char_length(detail_en) BETWEEN 1 AND 2000),
  detail_ar        text NOT NULL CHECK (char_length(detail_ar) BETWEEN 1 AND 2000),
  severity         text NOT NULL CHECK (severity IN ('low', 'medium', 'high', 'critical')),
  detection        text NOT NULL CHECK (detection IN ('setting', 'manual')),
  setting_field    text CHECK (setting_field IS NULL OR setting_field IN ('tenant_id', 'scim_enabled', 'allowed_domains', 'saml_enabled', 'review_cadence_days')),
  carrier_ref      text NOT NULL CHECK (char_length(carrier_ref) BETWEEN 1 AND 200),
  status           text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'investigating', 'resolved')),
  status_note      text CHECK (status_note IS NULL OR char_length(status_note) BETWEEN 1 AND 1000),
  updated_by       uuid REFERENCES users (id) ON UPDATE CASCADE,
  updated_at       timestamptz NOT NULL DEFAULT now(),
  created_at       timestamptz NOT NULL DEFAULT now(),
  CHECK ((detection = 'setting') = (setting_field IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS m365_gap_items_status ON m365_gap_items (status, severity);

ALTER TABLE m365_gap_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE m365_gap_items FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS m365_gap_items_read ON m365_gap_items;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_reset_owner') THEN
    EXECUTE 'CREATE POLICY m365_gap_items_read ON m365_gap_items FOR SELECT TO sham_definer, pmis_reset_owner '
      || 'USING (current_user IN (''sham_definer'', ''sham_definer'', ''sham_reset_owner'', ''sham_reset_owner'') OR app_is_seeding())';
  ELSE
    EXECUTE 'CREATE POLICY m365_gap_items_read ON m365_gap_items FOR SELECT TO sham_definer '
      || 'USING (current_user IN (''sham_definer'', ''sham_definer'', ''sham_reset_owner'', ''sham_reset_owner'') OR app_is_seeding())';
  END IF;
END $$;
DROP POLICY IF EXISTS rls_seed_write ON m365_gap_items;
DO $$
DECLARE roles text;
BEGIN
  SELECT string_agg(quote_ident(rolname), ', ' ORDER BY ord) INTO roles
    FROM unnest(ARRAY['sham_app', 'sham_app', 'sham_migrator', 'sham_migrator',
                      'sham_reset_owner', 'sham_reset_owner', 'sham_definer', 'sham_definer',
                      'sham_identity_owner', 'sham_identity_owner']) WITH ORDINALITY AS want(rolname, ord)
   WHERE EXISTS (SELECT 1 FROM pg_roles WHERE pg_roles.rolname = want.rolname);
  IF roles IS NULL THEN
    RAISE EXCEPTION '10601: no application role exists; refusing to create a PUBLIC seed policy';
  END IF;
  EXECUTE format('CREATE POLICY rls_seed_write ON m365_gap_items FOR ALL TO %s TO sham_app, pmis_app
  USING (app_is_seeding()) WITH CHECK (app_is_seeding())', roles);
END $$;
GRANT SELECT, INSERT, UPDATE, DELETE ON m365_gap_items TO sham_definer;

-- The gaps, read off docs/spec/m365-sso-scim.md and the live main state (rechecked 2027-01-01; the live M365
-- settings surface on main closed the former stand-in-page gap, so it is not seeded; the SSO carrier itself is
-- merged on main via migrations 9632-9634, so its row is seeded resolved, while the test account sign-in has
-- still not been run and stays an open manual gap).
INSERT INTO m365_gap_items (key, area, title_en, title_ar, detail_en, detail_ar, severity, detection, setting_field, carrier_ref, status, status_note) VALUES
  ('entra_registration', 'sso', 'Entra app registration missing', 'تسجيل تطبيق Entra مفقود',
   'Tenant id, client id and secret/certificate are not provided, so nothing can be activated from the seed (migration 8109).',
   'لم تُقدَّم بيانات المستأجر ومعرّف العميل والسرّ/الشهادة، فلا يمكن تفعيل أي شيء من القيم الأولية (الترحيل 8109).',
   'critical', 'setting', 'tenant_id', 'migration 8109 / setting security.m365_sso', 'open', NULL),
  ('scim_not_configured', 'scim', 'SCIM provisioning not configured in Entra', 'توفير SCIM غير مضبوط في Entra',
   'SCIM is off in the preset and no endpoint or token is entered in Entra provisioning, so no account is provisioned or deprovisioned.',
   'وضع SCIM معطّل في الإعدادات ولم يُدخل أي مسار أو رمز في توفير Entra، فلا يُوفَّر أي حساب أو يُلغى.',
   'high', 'setting', 'scim_enabled', 'migration 8109 / setting security.m365_sso', 'open', NULL),
  ('allowed_domains_unset', 'sso', 'Allowed domains unset', 'النطاقات المسموح بها غير محددة',
   'No allowed domain is set, so no account can pass the verified-email and allowed-domain rules yet.',
   'لم يُحدَّد أي نطاق مسموح، فلا يمكن لأي حساب أن يجتاز قاعدتي البريد الموثّق والنطاق المسموح بعد.',
   'high', 'setting', 'allowed_domains', 'migration 8109 / setting security.m365_sso', 'open', NULL),
  ('saml_jit_off', 'sso', 'SAML disabled and JIT provisioning off', 'تعطيل SAML وإيقاف التوفير الفوري',
   'The SAML carrier (migration 4264) is disabled and JIT provisioning is off, so SAML sign-in and just-in-time provisioning are both unavailable.',
   'ناقل SAML (الترحيل 4264) معطّل والتوفير الفوري متوقف، فتسجيل الدخول عبر SAML والتوفير الفوري غير متاحين.',
   'medium', 'setting', 'saml_enabled', 'migration 4264 / setting security.m365_sso', 'open', NULL),
  ('no_test_signin', 'sso', 'No test account sign-in run', 'لم يُجرَ تسجيل دخول تجريبي',
   'The SSO doors are merged on main (migrations 9632-9634, including test-connection), but the activation checklist step (test with one account, then enable) has not been run: no test account has signed in through SSO yet, because the Entra app-registration data is still missing and the preset stays off. A test-connection check is not a test account sign-in.',
   'أبواب SSO مدموجة على main (الترحيلات 9632-9634، ومنها اختبار الاتصال)، لكن خطوة قائمة التفعيل (اختبار حساب واحد ثم التفعيل) لم تُنفَّذ: لم يسجّل أي حساب تجريبي دخوله عبر SSO بعد، لأن بيانات تسجيل تطبيق Entra ما زالت مفقودة والإعدادات معطّلة. اختبار الاتصال ليس تسجيل دخول تجريبيًا بحساب.',
   'medium', 'manual', NULL, 'migrations 9632-9634 (merged SSO stack) / Entra activation', 'open', NULL),
  ('sso_carrier_unmerged', 'sso', 'SSO sign-in carrier merged on main', 'ناقل تسجيل الدخول الموحّد مدموج على main',
   'Closed: the OIDC/SAML/SCIM SSO stack is merged on main (migrations 9632-9634, doors /settings/sso and /settings/m365-sso). The former carrier #853 is closed unmerged; its unique items were transferred into that stack (migration 9633). Activation still waits for the Entra data (see entra_registration and no_test_signin).',
   'مغلقة: حزمة SSO (OIDC/SAML/SCIM) مدموجة على main (الترحيلات 9632-9634، بابا /settings/sso و/settings/m365-sso). الحاملة السابقة #853 مغلقة غير مدموجة، ونُقلت بنودها الفريدة إلى تلك الحزمة (الترحيل 9633). التفعيل ما زال بانتظار بيانات Entra (انظر entra_registration وno_test_signin).',
   'high', 'manual', NULL, 'migrations 9632-9634 (merged SSO stack)', 'resolved',
   'Merged on main via migrations 9632-9634; #853 closed unmerged (unique items transferred, migration 9633).'),
  ('review_cadence_unset', 'report', 'Gap review cadence unset', 'دورية مراجعة الفجوات غير محددة',
   'No review cadence is defined for this report, so nothing re-checks the gaps on a schedule. This report adds the cadence setting (default 30 days).',
   'لم تُحدَّد دورية لمراجعة هذا التقرير، فلا شيء يعيد فحص الفجوات وفق جدول. يضيف هذا التقرير إعداد الدورية (الافتراضي 30 يومًا).',
   'low', 'setting', 'review_cadence_days', 'this report (REP2-F1) / setting m365.gap_report', 'open', NULL)
ON CONFLICT (key) DO NOTHING;

-- The report: every gap with its live `detected` flag, plus summary counts.
CREATE OR REPLACE FUNCTION m365_gap_report_json() RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'pg_temp' AS $$
  WITH sso AS (SELECT value FROM public.settings WHERE key = 'security.m365_sso'),
       rep AS (SELECT value FROM public.settings WHERE key = 'm365.gap_report'),
       items AS (
         SELECT g.*,
           CASE g.setting_field
             WHEN 'tenant_id' THEN coalesce(nullif(btrim(sso.value ->> 'tenant_id'), '') IS NULL, true)
             WHEN 'scim_enabled' THEN NOT coalesce((sso.value ->> 'scim_enabled')::boolean, false)
             WHEN 'allowed_domains' THEN jsonb_array_length(coalesce(sso.value -> 'allowed_domains', '[]'::jsonb)) = 0
             WHEN 'saml_enabled' THEN NOT coalesce((sso.value ->> 'saml_enabled')::boolean, false)
             WHEN 'review_cadence_days' THEN coalesce((rep.value ->> 'review_cadence_days')::int, 0) <= 0
             ELSE g.status <> 'resolved'
           END AS detected
         FROM public.m365_gap_items g, sso, rep
       )
  SELECT jsonb_build_object(
    'generated_at', now(),
    'summary', jsonb_build_object(
      'total', (SELECT count(*) FROM items),
      'detected', (SELECT count(*) FROM items WHERE detected),
      'open', (SELECT count(*) FROM items WHERE status = 'open'),
      'investigating', (SELECT count(*) FROM items WHERE status = 'investigating'),
      'resolved', (SELECT count(*) FROM items WHERE status = 'resolved')),
    'sso', jsonb_build_object(
      'enabled', coalesce((SELECT (value ->> 'enabled')::boolean FROM sso), false),
      'tenant_set', coalesce(nullif(btrim((SELECT value ->> 'tenant_id' FROM sso)), '') IS NOT NULL, false),
      'oidc_enabled', coalesce((SELECT (value ->> 'oidc_enabled')::boolean FROM sso), false),
      'saml_enabled', coalesce((SELECT (value ->> 'saml_enabled')::boolean FROM sso), false),
      'scim_enabled', coalesce((SELECT (value ->> 'scim_enabled')::boolean FROM sso), false),
      'jit_provision', coalesce((SELECT (value ->> 'jit_provision')::boolean FROM sso), false),
      'allowed_domains', coalesce((SELECT value -> 'allowed_domains' FROM sso), '[]'::jsonb)),
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'key', key, 'area', area, 'title_en', title_en, 'title_ar', title_ar,
        'detail_en', detail_en, 'detail_ar', detail_ar, 'severity', severity,
        'detection', detection, 'setting_field', setting_field, 'carrier_ref', carrier_ref,
        'status', status, 'status_note', status_note, 'detected', detected,
        'updated_at', updated_at) ORDER BY severity DESC, key)
      FROM items), '[]'::jsonb))
$$;

-- The status workflow: open / investigating / resolved (reopening allowed), audited; a reopened gap notifies the System Admins when the setting says so.
-- p_version is the report version (the m365.gap_report setting version): a stale version refuses, so two admins cannot overwrite each other's status.
CREATE OR REPLACE FUNCTION m365_gap_item_set(p_key text, p_status text, p_note text, p_version integer, p_reason text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'pg_temp' AS $$
DECLARE a uuid := public.app_actor(); g public.m365_gap_items%ROWTYPE; why text := nullif(btrim(coalesce(p_reason, '')), '');
        note text := nullif(btrim(coalesce(p_note, '')), ''); cfg jsonb; notify_new boolean; v int;
BEGIN
  IF a IS NULL OR NOT public.app_can('settings', 'edit') THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_status NOT IN ('open', 'investigating', 'resolved') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/status', 'code', 'invalid', 'message', 'open, investigating or resolved.'))));
  END IF;
  IF why IS NULL OR char_length(why) NOT BETWEEN 3 AND 1000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/reason', 'code', 'invalid', 'message', 'A reason of 3 to 1000 characters.'))));
  END IF;
  IF note IS NOT NULL AND char_length(note) > 1000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/note', 'code', 'invalid', 'message', 'At most 1000 characters.'))));
  END IF;
  SELECT * INTO g FROM public.m365_gap_items WHERE key = p_key FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No such gap.')); END IF;
  SELECT value INTO cfg FROM public.settings WHERE key = 'm365.gap_report';
  v := coalesce((cfg ->> 'version')::int, 0);
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  UPDATE public.m365_gap_items SET status = p_status, status_note = note, updated_by = a, updated_at = now() WHERE key = p_key;
  PERFORM public.log_audit_write('m365_gap_item_update', 'm365_gap_item', p_key,
    jsonb_build_object('status', g.status, 'note', g.status_note),
    jsonb_build_object('status', p_status, 'note', note), why);
  notify_new := coalesce((cfg ->> 'notify_on_new_gap')::boolean, true);
  IF notify_new AND p_status = 'open' AND g.status <> 'open' THEN
    INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
    SELECT x.id, 'in_app', 'system', left('M365 gap reopened: ' || g.title_en, 200),
      left(g.title_en || E'\n' || coalesce(note, '') || E'\n' || why, 2000), '/reports/m365-gap'
    FROM public.group_members gm JOIN public.groups grp ON grp.id = gm.group_id AND grp.is_system_admins AND grp.is_active
    JOIN public.users x ON x.id = gm.user_id AND x.status = 'active' AND x.deleted_at IS NULL AND x.id <> a;
  END IF;
  RETURN public.m365_gap_report_json();
END $$;

-- The report's own settings.
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('m365.gap_report',
        '{"enabled": true, "review_cadence_days": 30, "notify_on_new_gap": true, "version": 0}'::jsonb,
        'M365 gap report (migration 10601, REP2-F1). The report itself is on by default; the cadence is how often the gaps are re-checked.',
        now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION m365_gap_report_settings_json() RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'pg_temp' AS $$
  SELECT jsonb_build_object('enabled', coalesce((s.value ->> 'enabled')::boolean, true),
           'review_cadence_days', coalesce((s.value ->> 'review_cadence_days')::int, 30),
           'notify_on_new_gap', coalesce((s.value ->> 'notify_on_new_gap')::boolean, true),
           'version', coalesce((s.value ->> 'version')::int, 0), 'updated_at', s.updated_at, 'updated_by', s.updated_by)
  FROM (SELECT 1) d LEFT JOIN public.settings s ON s.key = 'm365.gap_report'
$$;

CREATE OR REPLACE FUNCTION admin_set_m365_gap_report(p_body jsonb, p_reason text, p_version integer) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'pg_temp' AS $$
DECLARE cur jsonb; v int; nv jsonb; cad int;
BEGIN
  IF NOT public.app_can('settings', 'edit') THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF jsonb_typeof(p_body) <> 'object' OR (p_body ->> 'enabled') IS NULL OR (p_body ->> 'review_cadence_days') IS NULL OR (p_body ->> 'notify_on_new_gap') IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/', 'code', 'invalid', 'message', 'Send enabled, review_cadence_days and notify_on_new_gap.'))));
  END IF;
  cad := (p_body ->> 'review_cadence_days')::int;
  IF cad < 1 OR cad > 365 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/review_cadence_days', 'code', 'invalid', 'message', '1 to 365 days.'))));
  END IF;
  PERFORM 1 FROM public.settings WHERE key = 'm365.gap_report' FOR UPDATE;
  SELECT value INTO cur FROM public.settings WHERE key = 'm365.gap_report';
  v := coalesce((cur ->> 'version')::int, 0);
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  nv := jsonb_build_object('version', v + 1, 'enabled', (p_body ->> 'enabled')::boolean,
          'review_cadence_days', cad, 'notify_on_new_gap', (p_body ->> 'notify_on_new_gap')::boolean);
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('m365.gap_report', nv, 'M365 gap report (migration 10601, REP2-F1). The report itself is on by default; the cadence is how often the gaps are re-checked.', public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  PERFORM public.log_audit_write('m365_gap_report_settings_update', 'setting', 'm365.gap_report', cur, nv, btrim(p_reason));
  RETURN public.m365_gap_report_settings_json();
END $$;

DO $$
BEGIN
  ALTER FUNCTION m365_gap_report_json() OWNER TO sham_definer;
  ALTER FUNCTION m365_gap_item_set(text, text, text, integer, text) OWNER TO sham_definer;
  ALTER FUNCTION m365_gap_report_settings_json() OWNER TO sham_definer;
  ALTER FUNCTION admin_set_m365_gap_report(jsonb, text, integer) OWNER TO sham_definer;
  REVOKE ALL ON FUNCTION m365_gap_report_json(), m365_gap_item_set(text, text, text, integer, text), m365_gap_report_settings_json(), admin_set_m365_gap_report(jsonb, text, integer) FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION m365_gap_report_json(), m365_gap_item_set(text, text, text, integer, text), m365_gap_report_settings_json(), admin_set_m365_gap_report(jsonb, text, integer) TO sham_app;
  END IF;
END $$;

-- Data reset coverage (0152): the gap catalogue and its workflow state are reference data, so KEEP, next to access_requests.
-- data_reset_plan() is patched in place (0361 pattern), never redefined.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''m365_gap_items''' IN def) = 0 THEN
    IF position('''access_requests''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: access_requests was not found'; END IF;
    def := replace(def, '''access_requests''', '''access_requests'', ''m365_gap_items''');
  END IF;
  EXECUTE def;
END $$;

GRANT SELECT, UPDATE ON public.m365_gap_items TO sham_reset_owner;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('m365_gap_report_applied', 'setting', 'm365.gap_report',
        jsonb_build_object('gaps', 7, 'enabled', true, 'review_cadence_days', 30),
        'Migration 10601: M365 gap report (REP2-F1, K-5) seeded with 7 rows (6 open gaps, SSO carrier resolved); the report reads live SSO state.');
