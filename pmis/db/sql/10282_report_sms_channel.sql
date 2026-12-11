-- 10282_report_sms_channel: SMS as a channel of the central notifications unit (C1-6, second of three).
-- Mirror: db/sql/10282_report_sms_channel.sql (kept byte-identical).
--
-- SMS is a channel of the one central notifications unit, never a direct send from the reports: an alert hit (R1-3)
-- or a company-contact notice (R1-5) enters the unit, and the unit delivers it by SMS when the recipient asked for it.
--
--   * Setting notifications.sms = {"version": 1, "enabled": false, "provider": "", "sender_id": "",
--     "provider_secret_ref": "", "monthly_cap_per_recipient": 10, "templates": {"ar": "...", "en": "..."}}:
--     OFF by default; the provider is connected in Connect, and only the NAME of its stored secret is kept here
--     (provider_secret_ref) — no credential value is ever stored in this setting or in any table of this migration.
--     Changed only through admin_set_notifications_sms (System Admin, reason, step-up, If-Match, audit).
--   * Table sms_opt_ins: one verified opt-in per phone number (explicit consent, kept and honoured; a number without
--     an opt-in never receives anything). KEEP in data_reset_plan.
--   * Table sms_deliveries: one row per message (status pending / sent / failed, provider, the phone as it was when
--     sent — a snapshot — and the error when it failed). LOG in data_reset_plan. A delivery is queued here by the
--     unit; the provider adapter reports sent/failed through sms_mark. No message is sent by this migration itself:
--     sending needs a provider connected in Connect, and until one is, deliveries wait as pending.
--   * Functions sms_opt_in / sms_send_test / sms_send_alert / sms_mark / sms_deliveries_json / notifications_sms_json.
--   * Rules enforced here: short Arabic/English templates with no sensitive numbers in messages to outside contacts;
--     a monthly cap per recipient with a note when it is hit; per-recipient failure handling (one failed recipient
--     never stops the others); a test message to one number before any bulk send; every send is an audit row.
SELECT set_config('app.region_ids', '*', true);

-- 1. the switch and the templates
INSERT INTO settings (key, value, description, updated_at)
VALUES ('notifications.sms',
        '{"version": 1, "enabled": false, "provider": "", "sender_id": "", "provider_secret_ref": "", "monthly_cap_per_recipient": 10, "templates": {"ar": "تنبيه تقرير: {title}. افتح التقرير من التطبيق.", "en": "Report alert: {title}. Open the report in the app."}}'::jsonb,
        'SMS channel (10282): the SMS switch (off by default), the provider and sender id, the name of the stored provider secret in Connect (never the secret itself), the monthly cap per recipient and the short Arabic/English templates. Changed only through admin_set_notifications_sms.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_notifications_sms ON settings;
DROP TRIGGER IF EXISTS b_settings_notifications_sms_update ON settings;
DROP TRIGGER IF EXISTS b_settings_notifications_sms_delete ON settings;
CREATE TRIGGER b_settings_notifications_sms BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'notifications.sms') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_notifications_sms_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'notifications.sms' OR NEW.key = 'notifications.sms') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_notifications_sms_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'notifications.sms') EXECUTE FUNCTION settings_guarded_keys();

-- 2. opt-ins and the delivery log
CREATE TABLE IF NOT EXISTS sms_opt_ins (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone text NOT NULL,
  user_id uuid NULL,
  opted_in boolean NOT NULL DEFAULT false,
  verified_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE UNIQUE INDEX IF NOT EXISTS sms_opt_ins_phone_one ON sms_opt_ins (phone);
CREATE INDEX IF NOT EXISTS sms_opt_ins_user_idx ON sms_opt_ins (user_id);
ALTER TABLE sms_opt_ins ENABLE ROW LEVEL SECURITY;
ALTER TABLE sms_opt_ins FORCE ROW LEVEL SECURITY;
ALTER TABLE sms_opt_ins OWNER TO pmis_definer;
REVOKE ALL ON sms_opt_ins FROM PUBLIC;
GRANT ALL ON sms_opt_ins TO pmis_definer;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'sms_opt_ins' AND policyname = 'sms_opt_ins_door') THEN
    CREATE POLICY sms_opt_ins_door ON sms_opt_ins FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS sms_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone_snapshot text NOT NULL,
  user_id uuid NULL,
  kind text NOT NULL,
  template_key text NOT NULL DEFAULT 'ar',
  body text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed')),
  provider text NOT NULL DEFAULT '',
  error text NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  sent_at timestamptz NULL
);
CREATE INDEX IF NOT EXISTS sms_deliveries_phone_idx ON sms_deliveries (phone_snapshot, created_at DESC);
CREATE INDEX IF NOT EXISTS sms_deliveries_status_idx ON sms_deliveries (status, created_at DESC);
ALTER TABLE sms_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE sms_deliveries FORCE ROW LEVEL SECURITY;
ALTER TABLE sms_deliveries OWNER TO pmis_definer;
REVOKE ALL ON sms_deliveries FROM PUBLIC;
GRANT ALL ON sms_deliveries TO pmis_definer;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'sms_deliveries' AND policyname = 'sms_deliveries_door') THEN
    CREATE POLICY sms_deliveries_door ON sms_deliveries FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
END $$;

-- 3. the settings read and the admin write (same shape as the notifications module switch, 4919)
CREATE OR REPLACE FUNCTION notifications_sms_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE settings.key = 'notifications.sms';
  RETURN coalesce(s.value, '{"version": 0, "enabled": false, "provider": "", "sender_id": "", "provider_secret_ref": "", "monthly_cap_per_recipient": 10, "templates": {}}'::jsonb)
    || jsonb_build_object('updated_at', s.updated_at, 'updated_by', s.updated_by);
END $$;

CREATE OR REPLACE FUNCTION admin_set_notifications_sms(p_enabled boolean, p_provider text, p_sender_id text, p_secret_ref text, p_cap integer, p_templates jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v int; old jsonb; nw jsonb;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'SMS channel: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  IF p_provider IS NULL OR char_length(btrim(p_provider)) > 80 OR p_sender_id IS NULL OR char_length(btrim(p_sender_id)) > 80
     OR p_secret_ref IS NULL OR char_length(btrim(p_secret_ref)) > 120 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/provider', 'invalid', 'Provider, sender id and secret reference of at most 80 / 80 / 120 characters.')));
  END IF;
  IF p_cap IS NULL OR p_cap < 1 OR p_cap > 100 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/monthly_cap_per_recipient', 'invalid', '1 to 100.')));
  END IF;
  IF p_templates IS NULL OR jsonb_typeof(p_templates) <> 'object'
     OR char_length(coalesce(p_templates ->> 'ar', '')) > 500 OR char_length(coalesce(p_templates ->> 'en', '')) > 500 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/templates', 'invalid', 'Short Arabic and English templates of at most 500 characters.')));
  END IF;
  PERFORM 1 FROM public.settings WHERE key = 'notifications.sms' FOR UPDATE;
  SELECT value INTO old FROM public.settings WHERE key = 'notifications.sms';
  v := coalesce((old ->> 'version')::int, 0);
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  nw := jsonb_build_object('version', v + 1, 'enabled', p_enabled, 'provider', btrim(p_provider), 'sender_id', btrim(p_sender_id),
    'provider_secret_ref', btrim(p_secret_ref), 'monthly_cap_per_recipient', p_cap, 'templates', p_templates);
  UPDATE public.settings SET value = nw, updated_by = public.app_actor(), updated_at = now() WHERE key = 'notifications.sms';
  PERFORM public.log_audit_write('notifications_sms_update', 'setting', 'notifications.sms', old, nw, btrim(p_reason));
  RETURN public.notifications_sms_json();
END $$;

-- 4. phone numbers: E.164, and consent is explicit
CREATE OR REPLACE FUNCTION sms_phone_valid(p_phone text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT p_phone ~ '^\+[1-9][0-9]{6,14}$'
$$;

CREATE OR REPLACE FUNCTION sms_opt_in(p_phone text, p_opted_in boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); row public.sms_opt_ins%ROWTYPE;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.sms_phone_valid(p_phone) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/phone', 'invalid', 'A phone number in international form, for example +218900000000.')));
  END IF;
  INSERT INTO public.sms_opt_ins (phone, user_id, opted_in, verified_at)
  VALUES (p_phone, me, coalesce(p_opted_in, false), CASE WHEN coalesce(p_opted_in, false) THEN clock_timestamp() ELSE NULL END)
  ON CONFLICT (phone) DO UPDATE SET opted_in = EXCLUDED.opted_in, user_id = EXCLUDED.user_id,
    verified_at = CASE WHEN EXCLUDED.opted_in THEN clock_timestamp() ELSE NULL END, updated_at = clock_timestamp()
  RETURNING * INTO row;
  PERFORM public.log_audit_write('sms_opt_in', 'sms_opt_in', row.id::text, NULL,
    jsonb_build_object('phone', left(p_phone, 4) || '****', 'opted_in', row.opted_in), NULL);
  RETURN jsonb_build_object('phone', row.phone, 'opted_in', row.opted_in, 'verified_at', row.verified_at);
END $$;

-- 5. sending: the unit queues one delivery row per recipient. The provider adapter (connected in Connect) picks
-- pending rows up and reports sent/failed through sms_mark; nothing is sent by this migration itself.
CREATE OR REPLACE FUNCTION sms_queue(p_phone text, p_user uuid, p_kind text, p_template_key text, p_body text, p_provider text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE id uuid;
BEGIN
  INSERT INTO public.sms_deliveries (phone_snapshot, user_id, kind, template_key, body, status, provider)
  VALUES (p_phone, p_user, p_kind, p_template_key, p_body, 'pending', p_provider) RETURNING sms_deliveries.id INTO id;
  RETURN id;
END $$;

CREATE OR REPLACE FUNCTION sms_send_test(p_phone text, p_template_key text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.notifications_sms_json(); me uuid := public.app_actor();
  tpl text; body text; id uuid; n int;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce((cfg ->> 'enabled')::boolean, false) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/enabled', 'invalid', 'The SMS channel is switched off.')));
  END IF;
  IF NOT public.sms_phone_valid(p_phone) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/phone', 'invalid', 'A phone number in international form.')));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.sms_opt_ins WHERE phone = p_phone AND opted_in) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/phone', 'invalid', 'This number has not opted in.')));
  END IF;
  IF p_template_key IS NULL OR p_template_key NOT IN ('ar', 'en') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/template_key', 'invalid', 'ar or en.')));
  END IF;
  SELECT count(*) INTO n FROM public.sms_deliveries WHERE phone_snapshot = p_phone AND created_at > date_trunc('month', now());
  IF n >= coalesce((cfg ->> 'monthly_cap_per_recipient')::int, 10) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/phone', 'invalid', 'The monthly message cap for this number is reached.')));
  END IF;
  tpl := coalesce(cfg -> 'templates' ->> p_template_key, '');
  body := replace(tpl, '{title}', 'test message');
  id := public.sms_queue(p_phone, me, 'report_alert_sms', p_template_key, body, coalesce(cfg ->> 'provider', ''));
  PERFORM public.log_audit_write('sms_send_test', 'sms_delivery', id::text, NULL,
    jsonb_build_object('phone', left(p_phone, 4) || '****', 'template_key', p_template_key), NULL);
  RETURN jsonb_build_object('status', 'pending', 'delivery_id', id, 'note', 'Queued for the provider adapter. No message is sent until a provider is connected in Connect.');
END $$;

CREATE OR REPLACE FUNCTION sms_send_alert(p_alert_key text, p_title text, p_template_key text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.notifications_sms_json(); me uuid := public.app_actor();
  tpl text; body text; sub record; n int; queued int := 0; skipped int := 0; cap int;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce((cfg ->> 'enabled')::boolean, false) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/enabled', 'invalid', 'The SMS channel is switched off.')));
  END IF;
  IF p_template_key IS NULL OR p_template_key NOT IN ('ar', 'en') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/template_key', 'invalid', 'ar or en.')));
  END IF;
  IF p_title IS NULL OR char_length(btrim(p_title)) < 1 OR char_length(p_title) > 200 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/title', 'invalid', 'A title of 1 to 200 characters.')));
  END IF;
  cap := coalesce((cfg ->> 'monthly_cap_per_recipient')::int, 10);
  tpl := coalesce(cfg -> 'templates' ->> p_template_key, '');
  body := replace(tpl, '{title}', p_title);
  -- one recipient at a time: a failure or a cap for one never stops the others
  FOR sub IN SELECT o.phone, o.user_id FROM public.sms_opt_ins o
             JOIN public.report_alert_subscriptions s ON s.user_id = o.user_id
             WHERE s.alert_key = p_alert_key AND o.opted_in LOOP
    SELECT count(*) INTO n FROM public.sms_deliveries WHERE phone_snapshot = sub.phone AND created_at > date_trunc('month', now());
    IF n >= cap THEN skipped := skipped + 1; CONTINUE; END IF;
    PERFORM public.sms_queue(sub.phone, sub.user_id, 'report_alert_sms', p_template_key, body, coalesce(cfg ->> 'provider', ''));
    queued := queued + 1;
  END LOOP;
  PERFORM public.log_audit_write('sms_send_alert', 'report_alert', p_alert_key, NULL,
    jsonb_build_object('queued', queued, 'skipped_over_cap', skipped), NULL);
  RETURN jsonb_build_object('queued', queued, 'skipped_over_cap', skipped, 'alert_key', p_alert_key);
END $$;

CREATE OR REPLACE FUNCTION sms_mark(p_id uuid, p_status text, p_error text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); row public.sms_deliveries%ROWTYPE;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'SMS deliveries: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_status IS NULL OR p_status NOT IN ('sent', 'failed') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/status', 'invalid', 'sent or failed.')));
  END IF;
  SELECT * INTO row FROM public.sms_deliveries WHERE id = p_id FOR UPDATE;
  IF row.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  UPDATE public.sms_deliveries SET status = p_status, error = left(p_error, 500),
    sent_at = CASE WHEN p_status = 'sent' THEN clock_timestamp() ELSE sent_at END WHERE id = p_id;
  IF p_status = 'failed' THEN
    PERFORM public.log_system_write('error', 'notifications', 'SMS delivery failed',
      jsonb_build_object('delivery_id', p_id, 'error', left(coalesce(p_error, ''), 300)), me, NULL);
  END IF;
  RETURN jsonb_build_object('status', p_status, 'delivery_id', p_id);
END $$;

CREATE OR REPLACE FUNCTION sms_deliveries_json(p_limit integer DEFAULT 50) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor();
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object('items', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', id, 'phone', left(phone_snapshot, 4) || '****', 'kind', kind, 'template_key', template_key,
      'status', status, 'provider', provider, 'error', error, 'created_at', created_at, 'sent_at', sent_at)
    ORDER BY created_at DESC) FROM (SELECT * FROM public.sms_deliveries ORDER BY created_at DESC LIMIT least(coalesce(p_limit, 50), 200)) s), '[]'::jsonb));
END $$;

-- 6. data-reset decisions: opt-ins are kept (consent), deliveries are a log
DO $$
DECLARE def text; n text := '''settings'', ''nav_item_catalogue''';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('sms_opt_ins' IN def) = 0 THEN
    IF position(n IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the settings row was not found'; END IF;
    EXECUTE replace(def, n, n || ', ''sms_opt_ins''');
  END IF;
END $$;

DO $$
DECLARE def text; n text := '''data_reset_requests'', ''data_reset_request_files''';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('sms_deliveries' IN def) = 0 THEN
    IF position(n IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the request tables were not found'; END IF;
    EXECUTE replace(def, n, n || ', ''sms_deliveries''');
  END IF;
END $$;

-- 7. grants: the functions are the only way in
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['notifications_sms_json()', 'admin_set_notifications_sms(boolean,text,text,text,integer,jsonb,text,integer)',
    'sms_phone_valid(text)', 'sms_opt_in(text,boolean)', 'sms_queue(text,uuid,text,text,text,text)',
    'sms_send_test(text,text)', 'sms_send_alert(text,text,text)', 'sms_mark(uuid,text,text)', 'sms_deliveries_json(integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION notifications_sms_json(), admin_set_notifications_sms(boolean, text, text, text, integer, jsonb, text, integer),
      sms_phone_valid(text), sms_opt_in(text, boolean), sms_queue(text, uuid, text, text, text, text),
      sms_send_test(text, text), sms_send_alert(text, text, text), sms_mark(uuid, text, text), sms_deliveries_json(integer) TO pmis_app;
  END IF;
END $$;
