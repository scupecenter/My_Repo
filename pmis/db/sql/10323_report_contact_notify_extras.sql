-- 10323_report_contact_notify_extras: C1-16 contact notification additions for the Report Center
-- (combined proposal v2, wave 0; depends on R1-5 for company-contact notifications).
--
-- Items: sender summary after notifying contacts ("sent to 3 contacts,
-- failed 1"); test send to one contact before bulk send.
--
-- Contracts honoured (group-1 report-center research):
--   * Notifications to company contacts are notice-only: report name +
--     as-of time + sender note, no figures and no file, through the same
--     mail policy and templates (Arabic/English) as R1-5.
--   * One row per contact in report_delivery_contacts, with the address as
--     sent and the status (pending/sent/failed); the company and contact
--     names are stored as a snapshot, not a live reference. A test send is
--     a row of its own with status 'test' — never mixed into the bulk count.
--   * The key reports.company_contacts ({"enabled": false}) gates sending:
--     while it is off the doors refuse (action_forbidden) and the bulk run
--     records "skipped" in its last error. The two C1-16 switches live in
--     the same key when R1-5 lands; until then this key
--     (reports.contact_notify) carries them, and the read door prefers
--     reports.company_contacts for the fields when present.
--   * The summary is a read over report_delivery_contacts: counts
--     sent/failed/pending plus the failed contacts with their reasons, and
--     an in-app summary notification (kind report_contact_notice_summary)
--     to the sender. "Retry the failed ones only" re-queues mail to the
--     failed contacts of that delivery and nothing else.
-- Additive: one settings key, two tables, nine functions. No table is
-- dropped, no existing row is changed.
-- Mirror: db/sql/10323_report_contact_notify_extras.sql (kept identical).

-- The reports.notify_contacts action is new: extend the PermissionAction
-- enum so the doors below (and app_actor_is_admin) can check it. Guarded.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
    WHERE t.typname = 'PermissionAction' AND e.enumlabel = 'notify_contacts') THEN
    ALTER TYPE "PermissionAction" ADD VALUE 'notify_contacts';
  END IF;
END $$;

SELECT set_config('app.region_ids', '*', true);
GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('reports.contact_notify',
        '{"notify_sender_summary": true, "test_send_enabled": true}'::jsonb,
        'C1-16 (10323): company-contact notification extras (sender summary, test send). Changed only through admin_set_report_contact_notify; merged into reports.company_contacts when R1-5 lands.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_report_contact_notify ON settings;
DROP TRIGGER IF EXISTS b_settings_report_contact_notify_update ON settings;
DROP TRIGGER IF EXISTS b_settings_report_contact_notify_delete ON settings;
CREATE TRIGGER b_settings_report_contact_notify BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'reports.contact_notify') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_report_contact_notify_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'reports.contact_notify' OR NEW.key = 'reports.contact_notify') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_report_contact_notify_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'reports.contact_notify') EXECUTE FUNCTION settings_guarded_keys();

CREATE OR REPLACE FUNCTION report_contact_notify_normalize(p jsonb, p_strict boolean) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  d jsonb := '{"notify_sender_summary": true, "test_send_enabled": true}'::jsonb;
  bad text; out jsonb := '{}'::jsonb;
BEGIN
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN
    IF p_strict THEN PERFORM public.wfe_err1('/', 'invalid', 'The contact notification settings must be an object.'); END IF;
    RETURN d;
  END IF;
  IF p_strict THEN
    SELECT string_agg(key, ', ' ORDER BY key COLLATE "C") INTO bad FROM jsonb_object_keys(p) key
     WHERE key NOT IN ('notify_sender_summary', 'test_send_enabled');
    IF bad IS NOT NULL THEN PERFORM public.wfe_err1('/', 'unknown_field', format('Unknown keys: %s', bad)); END IF;
  END IF;
  IF jsonb_typeof(p -> 'notify_sender_summary') = 'boolean' THEN out := out || jsonb_build_object('notify_sender_summary', p -> 'notify_sender_summary');
  ELSIF p_strict THEN PERFORM public.wfe_err1('/notify_sender_summary', 'invalid', 'notify_sender_summary is true or false.');
  ELSE out := out || jsonb_build_object('notify_sender_summary', d -> 'notify_sender_summary'); END IF;
  IF jsonb_typeof(p -> 'test_send_enabled') = 'boolean' THEN out := out || jsonb_build_object('test_send_enabled', p -> 'test_send_enabled');
  ELSIF p_strict THEN PERFORM public.wfe_err1('/test_send_enabled', 'invalid', 'test_send_enabled is true or false.');
  ELSE out := out || jsonb_build_object('test_send_enabled', d -> 'test_send_enabled'); END IF;
  RETURN out;
END $$;

-- The two switches, read from reports.company_contacts when R1-5 has put
-- them there, else from this key, else the defaults. `enabled` is always
-- read from reports.company_contacts ({"enabled": false} by default).
CREATE OR REPLACE FUNCTION report_contact_notify_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cc jsonb; own jsonb;
BEGIN
  SELECT value INTO cc FROM public.settings WHERE key = 'reports.company_contacts';
  SELECT value INTO own FROM public.settings WHERE key = 'reports.contact_notify';
  RETURN public.report_contact_notify_normalize(
    coalesce(cc, '{}'::jsonb) || coalesce(own, '{}'::jsonb), false)
    || jsonb_build_object('enabled', coalesce((cc ->> 'enabled')::boolean, false));
END $$;

CREATE OR REPLACE FUNCTION report_contact_notify_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'reports.contact_notify';
  RETURN public.report_contact_notify_cfg() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('reports.contact_notify'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_set_report_contact_notify(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; nxt jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  nxt := public.report_contact_notify_normalize(p_body, true);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('reports.contact_notify', public.report_contact_notify_normalize(NULL, false), 'C1-16 (10323): company-contact notification extras.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'reports.contact_notify' FOR UPDATE;
  cur := public.report_contact_notify_cfg();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('reports.contact_notify') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF (cur - 'enabled') = nxt THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the contact notification settings.'));
  END IF;
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'reports.contact_notify';
  res := public.report_contact_notify_state();
  PERFORM public.log_audit_write('report_contact_notify_update', 'setting', 'reports.contact_notify', cur, public.report_contact_notify_cfg(), btrim(p_reason));
  RETURN res;
END $$;

-- One row per contact per delivery (R1-5's table, created here so the
-- summary and the test send have something to read). delivery_id is the
-- R1-5 delivery when it lands; until then it is the bulk-send id the API
-- generates. Names are snapshots, not live references.
CREATE TABLE IF NOT EXISTS report_delivery_contacts (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  delivery_id   uuid,
  report_key    text NOT NULL CHECK (char_length(btrim(report_key)) BETWEEN 1 AND 120),
  contact_id    uuid REFERENCES company_contacts(id) ON UPDATE CASCADE ON DELETE SET NULL,
  company_name  text NOT NULL CHECK (char_length(btrim(company_name)) BETWEEN 1 AND 200),
  contact_name  text NOT NULL CHECK (char_length(btrim(contact_name)) BETWEEN 1 AND 120),
  address       text NOT NULL CHECK (char_length(btrim(address)) BETWEEN 1 AND 200),
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed', 'test')),
  error         text CHECK (error IS NULL OR char_length(error) <= 300),
  is_test       boolean NOT NULL DEFAULT false,
  sent_by       uuid REFERENCES users(id) ON UPDATE CASCADE ON DELETE SET NULL,
  sent_at       timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS report_delivery_contacts_delivery ON report_delivery_contacts (delivery_id, status);
CREATE INDEX IF NOT EXISTS report_delivery_contacts_report ON report_delivery_contacts (report_key, created_at DESC);

-- One summary notification per delivery, so the sender is never notified twice.
CREATE TABLE IF NOT EXISTS report_contact_notice_summaries (
  delivery_id   uuid PRIMARY KEY,
  sent          integer NOT NULL DEFAULT 0,
  failed        integer NOT NULL DEFAULT 0,
  pending       integer NOT NULL DEFAULT 0,
  notified_at   timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE report_delivery_contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE report_delivery_contacts FORCE ROW LEVEL SECURITY;
ALTER TABLE report_contact_notice_summaries ENABLE ROW LEVEL SECURITY;
ALTER TABLE report_contact_notice_summaries FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_select ON report_delivery_contacts;
CREATE POLICY rls_select ON report_delivery_contacts FOR SELECT USING (app_is_seeding() OR sent_by = app_actor() OR public.app_actor_is_system_admin());
DROP POLICY IF EXISTS rls_select ON report_contact_notice_summaries;
CREATE POLICY rls_select ON report_contact_notice_summaries FOR SELECT USING (app_is_seeding() OR app_actor() IS NOT NULL);
DROP POLICY IF EXISTS rls_seed_write ON report_delivery_contacts;
CREATE POLICY rls_seed_write ON report_delivery_contacts FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());
DROP POLICY IF EXISTS rls_seed_write ON report_contact_notice_summaries;
CREATE POLICY rls_seed_write ON report_contact_notice_summaries FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());

COMMENT ON TABLE report_delivery_contacts IS 'C1-16 (10323): one row per contact per report delivery (status pending/sent/failed/test). The sender summary reads this table; names are snapshots.';
COMMENT ON TABLE report_contact_notice_summaries IS 'C1-16 (10323): one summary notification per delivery (dedupe).';

-- The sender summary of one delivery: counts plus the failed contacts with
-- their reasons. Test sends are never counted (they are rows of their own).
CREATE OR REPLACE FUNCTION report_contact_notice_summary(p_delivery_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); n int;
BEGIN
  IF me IS NULL THEN PERFORM public.wf_err('unauthenticated'); END IF;
  SELECT count(*) INTO n FROM report_delivery_contacts WHERE delivery_id = p_delivery_id;
  IF n = 0 THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT EXISTS (SELECT 1 FROM report_delivery_contacts WHERE delivery_id = p_delivery_id AND (sent_by = me OR public.app_actor_is_system_admin())) THEN
    RAISE EXCEPTION 'contact notice: only the sender reads the summary' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object('delivery_id', p_delivery_id,
    'report_key', (SELECT report_key FROM report_delivery_contacts WHERE delivery_id = p_delivery_id LIMIT 1),
    'sent', (SELECT count(*) FROM report_delivery_contacts WHERE delivery_id = p_delivery_id AND status = 'sent' AND NOT is_test),
    'failed', (SELECT count(*) FROM report_delivery_contacts WHERE delivery_id = p_delivery_id AND status = 'failed' AND NOT is_test),
    'pending', (SELECT count(*) FROM report_delivery_contacts WHERE delivery_id = p_delivery_id AND status = 'pending' AND NOT is_test),
    'tests', (SELECT count(*) FROM report_delivery_contacts WHERE delivery_id = p_delivery_id AND is_test),
    'failed_contacts', coalesce((SELECT jsonb_agg(jsonb_build_object('contact_name', contact_name, 'company_name', company_name, 'address', address, 'error', error) ORDER BY created_at)
      FROM report_delivery_contacts WHERE delivery_id = p_delivery_id AND status = 'failed' AND NOT is_test), '[]'::jsonb),
    'summary_notified', EXISTS (SELECT 1 FROM report_contact_notice_summaries WHERE delivery_id = p_delivery_id));
END $$;

-- Send the summary to the sender as an in-app notification (kind
-- report_contact_notice_summary), once per delivery. The summary stays in
-- the sender's inbox. Skipped when the setting is off.
CREATE OR REPLACE FUNCTION report_contact_notice_summary_notify(p_delivery_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); s jsonb; cfg jsonb := public.report_contact_notify_cfg(); sender uuid;
BEGIN
  IF me IS NULL THEN PERFORM public.wf_err('unauthenticated'); END IF;
  s := public.report_contact_notice_summary(p_delivery_id);
  IF NOT (cfg ->> 'notify_sender_summary')::boolean THEN
    RETURN s || jsonb_build_object('notified', false, 'reason', 'notify_sender_summary is off');
  END IF;
  SELECT sent_by INTO sender FROM report_delivery_contacts WHERE delivery_id = p_delivery_id AND sent_by IS NOT NULL LIMIT 1;
  INSERT INTO report_contact_notice_summaries (delivery_id, sent, failed, pending)
  VALUES (p_delivery_id, (s ->> 'sent')::int, (s ->> 'failed')::int, (s ->> 'pending')::int)
  ON CONFLICT (delivery_id) DO NOTHING;
  IF FOUND THEN
    INSERT INTO public.notifications (user_id, channel, kind, title, body, link, module_key)
    SELECT sender, 'in_app', 'report_contact_notice_summary',
      CASE WHEN coalesce(u.locale, 'en') = 'ar' THEN 'ملخص إشعار جهات الاتصال' ELSE 'Contact notification summary' END,
      CASE WHEN coalesce(u.locale, 'en') = 'ar'
        THEN format('أُرسل الإشعار إلى %s جهات، فشل %s، في الانتظار %s.', s ->> 'sent', s ->> 'failed', s ->> 'pending')
        ELSE format('Notification sent to %s contacts, failed %s, pending %s.', s ->> 'sent', s ->> 'failed', s ->> 'pending') END,
      '/reports?delivery=' || p_delivery_id::text, 'reports' FROM users u WHERE u.id = sender;
    RETURN s || jsonb_build_object('notified', true);
  END IF;
  RETURN s || jsonb_build_object('notified', false, 'reason', 'already notified');
END $$;

-- Prepare a test send: check the key, the switch and the contact, and
-- insert the pending test row. The API queues the mail and then finalises
-- the row through report_contact_row_set. The test never counts as a bulk
-- delivery.
CREATE OR REPLACE FUNCTION report_contact_test_send_prepare(p_contact_id uuid, p_report_key text, p_note text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); cfg jsonb := public.report_contact_notify_cfg(); c company_contacts%ROWTYPE; party text; rid uuid; did uuid;
BEGIN
  IF me IS NULL THEN PERFORM public.wf_err('unauthenticated'); END IF;
  IF NOT (cfg ->> 'enabled')::boolean THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Company contact notifications are off (reports.company_contacts).'));
  END IF;
  IF NOT (cfg ->> 'test_send_enabled')::boolean THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Test send is off.'));
  END IF;
  IF NOT (public.app_actor_is_admin('reports', 'notify_contacts') OR public.app_actor_is_system_admin()) THEN
    RAISE EXCEPTION 'contact notice: reports.notify_contacts required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO c FROM company_contacts WHERE id = p_contact_id;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT c.is_active OR c.email IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/contact_id', 'invalid', 'The contact is inactive or has no email address.')));
  END IF;
  SELECT name_en INTO party FROM external_parties WHERE id = c.party_id;
  INSERT INTO report_delivery_contacts (delivery_id, report_key, contact_id, company_name, contact_name, address, status, is_test, sent_by)
  VALUES (gen_random_uuid(), btrim(p_report_key), c.id, coalesce(party, ''), c.name, c.email, 'pending', true, me)
  RETURNING id, delivery_id INTO rid, did;
  RETURN jsonb_build_object('row_id', rid, 'delivery_id', did, 'report_key', btrim(p_report_key),
    'contact_name', c.name, 'company_name', coalesce(party, ''),
    'address', c.email, 'note', NULLIF(btrim(coalesce(p_note, '')), ''));
END $$;

-- Finalise one delivery row (test or bulk) with its outcome.
CREATE OR REPLACE FUNCTION report_contact_row_set(p_row_id uuid, p_status text, p_error text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); r report_delivery_contacts%ROWTYPE;
BEGIN
  IF me IS NULL THEN PERFORM public.wf_err('unauthenticated'); END IF;
  IF p_status NOT IN ('sent', 'failed') THEN PERFORM public.wf_err('validation_failed'); END IF;
  SELECT * INTO r FROM report_delivery_contacts WHERE id = p_row_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF r.sent_by <> me AND NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'contact notice: only the sender records the outcome' USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE report_delivery_contacts SET status = p_status, error = NULLIF(btrim(coalesce(p_error, '')), ''), sent_at = now() WHERE id = p_row_id;
  RETURN jsonb_build_object('row_id', p_row_id, 'status', p_status);
END $$;

-- The failed contacts of a delivery, for the "retry the failed ones only"
-- button: the API re-queues mail to exactly these rows and finalises each
-- through report_contact_row_set.
CREATE OR REPLACE FUNCTION report_contact_failed_list(p_delivery_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor();
BEGIN
  IF me IS NULL THEN PERFORM public.wf_err('unauthenticated'); END IF;
  IF NOT EXISTS (SELECT 1 FROM report_delivery_contacts WHERE delivery_id = p_delivery_id AND (sent_by = me OR public.app_actor_is_system_admin())) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('row_id', id, 'contact_name', contact_name, 'company_name', company_name, 'address', address, 'error', error) ORDER BY created_at)
    FROM report_delivery_contacts WHERE delivery_id = p_delivery_id AND status = 'failed' AND NOT is_test), '[]'::jsonb);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'report_contact_notify_normalize(jsonb,boolean)', 'report_contact_notify_cfg()', 'report_contact_notify_state()',
    'admin_set_report_contact_notify(jsonb,text,integer)',
    'report_contact_notice_summary(uuid)', 'report_contact_notice_summary_notify(uuid)',
    'report_contact_test_send_prepare(uuid,text,text)', 'report_contact_row_set(uuid,text,text)',
    'report_contact_failed_list(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION report_contact_notify_state() TO pmis_app;
    GRANT EXECUTE ON FUNCTION admin_set_report_contact_notify(jsonb, text, integer) TO pmis_app;
    GRANT EXECUTE ON FUNCTION report_contact_notice_summary(uuid) TO pmis_app;
    GRANT EXECUTE ON FUNCTION report_contact_notice_summary_notify(uuid) TO pmis_app;
    GRANT EXECUTE ON FUNCTION report_contact_test_send_prepare(uuid, text, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION report_contact_row_set(uuid, text, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION report_contact_failed_list(uuid) TO pmis_app;
    REVOKE ALL ON FUNCTION report_contact_notify_normalize(jsonb, boolean) FROM pmis_app;
    REVOKE ALL ON FUNCTION report_contact_notify_cfg() FROM pmis_app;
  END IF;
END $$;

GRANT SELECT ON report_delivery_contacts, report_contact_notice_summaries TO pmis_definer;
GRANT SELECT ON report_delivery_contacts, report_contact_notice_summaries TO pmis_app;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON report_delivery_contacts, report_contact_notice_summaries FROM pmis_app;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('report_contact_notify_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'reports.contact_notify',
          'tables', jsonb_build_array('report_delivery_contacts', 'report_contact_notice_summaries'),
          'read', 'report_contact_notify_state', 'write', 'admin_set_report_contact_notify',
          'audit', jsonb_build_array('report_contact_notify_update')),
        'C1-16: company-contact notification extras (sender summary, test send) — migration 10323.');
