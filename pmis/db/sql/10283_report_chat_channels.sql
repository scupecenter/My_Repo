-- 10283_report_chat_channels: Slack, Teams and WhatsApp as channels of the central notifications unit (C1-6, third of three).
-- Mirror: db/sql/10283_report_chat_channels.sql (kept byte-identical).
--
-- Three channels as adapters of the one central notifications unit, never a direct send from the schedule: a scheduled
-- run that succeeded (R1-3) enters the unit, and the unit delivers it to the recipient's chosen channel.
--
--   * Setting notifications.channels = {"version": 1, "enabled": false, "slack": {"enabled": false, "workspace": "",
--     "channel": "", "secret_ref": ""}, "teams": {"enabled": false, "team": "", "channel": "", "secret_ref": ""},
--     "whatsapp": {"enabled": false, "provider": "", "template_name": "", "secret_ref": ""},
--     "rate_limit_per_hour": 20, "templates": {"slack": "...", "teams": "...", "whatsapp": "..."}}:
--     each channel switched separately with its own stop switch; only the NAME of each stored secret is kept here
--     (secret_ref) — no credential value is ever stored in this setting or in any table of this migration.
--     Changed only through admin_set_notifications_channels (System Admin, reason, step-up, If-Match, audit).
--   * Table channel_deliveries: one row per delivery (channel, recipient, report, status pending / sent / failed,
--     error). LOG in data_reset_plan. A delivery is queued here by the unit; the channel adapter reports sent/failed
--     through channel_mark. A failure in one channel is logged and tells the owner without dropping the other channels.
--   * Table channel_recipient_prefs: the recipient-to-channel link (one preferred target per channel per user).
--     KEEP in data_reset_plan.
--   * Functions channel_test / channel_send / channel_mark / channel_deliveries_json / channel_prefs_json /
--     channel_pref_save / notifications_channels_json. Messages to outside contacts carry no file, only a signed link.
SELECT set_config('app.region_ids', '*', true);

-- 1. the switches, one per channel
INSERT INTO settings (key, value, description, updated_at)
VALUES ('notifications.channels',
        '{"version": 1, "enabled": false, "slack": {"enabled": false, "workspace": "", "channel": "", "secret_ref": ""}, "teams": {"enabled": false, "team": "", "channel": "", "secret_ref": ""}, "whatsapp": {"enabled": false, "provider": "", "template_name": "", "secret_ref": ""}, "rate_limit_per_hour": 20, "templates": {"slack": "Report ready: {title}. {link}", "teams": "Report ready: {title}. {link}", "whatsapp": "Report ready: {title}. Open it in the app: {link}"}}'::jsonb,
        'Chat channels (10283): the Slack / Teams / WhatsApp switches (each off by default, each with its own stop switch), the workspace / team / provider links, the names of the stored secrets in Connect (never the secrets themselves), the hourly rate limit and the per-channel templates. Changed only through admin_set_notifications_channels.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_notifications_channels ON settings;
DROP TRIGGER IF EXISTS b_settings_notifications_channels_update ON settings;
DROP TRIGGER IF EXISTS b_settings_notifications_channels_delete ON settings;
CREATE TRIGGER b_settings_notifications_channels BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'notifications.channels') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_notifications_channels_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'notifications.channels' OR NEW.key = 'notifications.channels') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_notifications_channels_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'notifications.channels') EXECUTE FUNCTION settings_guarded_keys();

-- 2. the delivery log and the recipient-to-channel link
CREATE TABLE IF NOT EXISTS channel_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  channel text NOT NULL CHECK (channel IN ('slack', 'teams', 'whatsapp')),
  recipient_key text NOT NULL,
  report_key text NOT NULL,
  kind text NOT NULL DEFAULT 'report_delivery',
  body text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed')),
  error text NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  sent_at timestamptz NULL
);
CREATE INDEX IF NOT EXISTS channel_deliveries_channel_idx ON channel_deliveries (channel, created_at DESC);
CREATE INDEX IF NOT EXISTS channel_deliveries_report_idx ON channel_deliveries (report_key, created_at DESC);
ALTER TABLE channel_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE channel_deliveries FORCE ROW LEVEL SECURITY;
ALTER TABLE channel_deliveries OWNER TO pmis_definer;
REVOKE ALL ON channel_deliveries FROM PUBLIC;
GRANT ALL ON channel_deliveries TO pmis_definer;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'channel_deliveries' AND policyname = 'channel_deliveries_door') THEN
    CREATE POLICY channel_deliveries_door ON channel_deliveries FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS channel_recipient_prefs (
  user_id uuid NOT NULL,
  channel text NOT NULL CHECK (channel IN ('slack', 'teams', 'whatsapp')),
  target text NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (user_id, channel)
);
ALTER TABLE channel_recipient_prefs ENABLE ROW LEVEL SECURITY;
ALTER TABLE channel_recipient_prefs FORCE ROW LEVEL SECURITY;
ALTER TABLE channel_recipient_prefs OWNER TO pmis_definer;
REVOKE ALL ON channel_recipient_prefs FROM PUBLIC;
GRANT ALL ON channel_recipient_prefs TO pmis_definer;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'channel_recipient_prefs' AND policyname = 'channel_recipient_prefs_door') THEN
    CREATE POLICY channel_recipient_prefs_door ON channel_recipient_prefs FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
END $$;

-- 3. the settings read and the admin write (same shape as the notifications module switch, 4919)
CREATE OR REPLACE FUNCTION notifications_channels_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE settings.key = 'notifications.channels';
  RETURN coalesce(s.value, '{"version": 0, "enabled": false, "slack": {"enabled": false}, "teams": {"enabled": false}, "whatsapp": {"enabled": false}, "rate_limit_per_hour": 20, "templates": {}}'::jsonb)
    || jsonb_build_object('updated_at', s.updated_at, 'updated_by', s.updated_by);
END $$;

CREATE OR REPLACE FUNCTION notifications_channel_cfg(p_channel text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce((SELECT value -> p_channel FROM public.settings WHERE key = 'notifications.channels'), '{}'::jsonb)
$$;

CREATE OR REPLACE FUNCTION admin_set_notifications_channels(p_enabled boolean, p_slack jsonb, p_teams jsonb, p_whatsapp jsonb, p_rate_limit integer, p_templates jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v int; old jsonb; nw jsonb; c text;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'chat channels: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  FOR c IN SELECT * FROM unnest(ARRAY['slack', 'teams', 'whatsapp']) LOOP
    IF (CASE c WHEN 'slack' THEN p_slack WHEN 'teams' THEN p_teams ELSE p_whatsapp END) IS NULL
       OR jsonb_typeof(CASE c WHEN 'slack' THEN p_slack WHEN 'teams' THEN p_teams ELSE p_whatsapp END) <> 'object' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/' || c, 'invalid', 'An object.')));
    END IF;
  END LOOP;
  IF p_rate_limit IS NULL OR p_rate_limit < 1 OR p_rate_limit > 200 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/rate_limit_per_hour', 'invalid', '1 to 200.')));
  END IF;
  IF p_templates IS NULL OR jsonb_typeof(p_templates) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/templates', 'invalid', 'An object.')));
  END IF;
  PERFORM 1 FROM public.settings WHERE key = 'notifications.channels' FOR UPDATE;
  SELECT value INTO old FROM public.settings WHERE key = 'notifications.channels';
  v := coalesce((old ->> 'version')::int, 0);
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  nw := jsonb_build_object('version', v + 1, 'enabled', p_enabled, 'slack', p_slack, 'teams', p_teams,
    'whatsapp', p_whatsapp, 'rate_limit_per_hour', p_rate_limit, 'templates', p_templates);
  UPDATE public.settings SET value = nw, updated_by = public.app_actor(), updated_at = now() WHERE key = 'notifications.channels';
  PERFORM public.log_audit_write('notifications_channels_update', 'setting', 'notifications.channels', old, nw, btrim(p_reason));
  RETURN public.notifications_channels_json();
END $$;

-- 4. sending: one channel at a time, each queued on its own. A failure in one channel never drops the others.
CREATE OR REPLACE FUNCTION channel_send(p_channel text, p_report_key text, p_recipient_key text, p_body text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.notifications_channels_json(); me uuid := public.app_actor();
  ch jsonb; n int; id uuid;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_channel IS NULL OR p_channel NOT IN ('slack', 'teams', 'whatsapp') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/channel', 'invalid', 'slack, teams or whatsapp.')));
  END IF;
  IF NOT coalesce((cfg ->> 'enabled')::boolean, false) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/enabled', 'invalid', 'The chat channels are switched off.')));
  END IF;
  ch := cfg -> p_channel;
  IF NOT coalesce((ch ->> 'enabled')::boolean, false) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/channel', 'invalid', 'This channel is switched off.')));
  END IF;
  IF p_report_key IS NULL OR char_length(btrim(p_report_key)) < 1 OR char_length(p_report_key) > 120
     OR p_recipient_key IS NULL OR char_length(btrim(p_recipient_key)) < 1 OR char_length(p_recipient_key) > 200
     OR p_body IS NULL OR char_length(btrim(p_body)) < 1 OR char_length(p_body) > 2000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/body', 'invalid', 'Report key, recipient and a body of 1 to 2000 characters.')));
  END IF;
  SELECT count(*) INTO n FROM public.channel_deliveries WHERE channel = p_channel AND created_at > now() - interval '1 hour';
  IF n >= coalesce((cfg ->> 'rate_limit_per_hour')::int, 20) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/channel', 'invalid', 'The hourly rate limit for this channel is reached.')));
  END IF;
  INSERT INTO public.channel_deliveries (channel, recipient_key, report_key, body, status)
  VALUES (p_channel, p_recipient_key, p_report_key, p_body, 'pending') RETURNING channel_deliveries.id INTO id;
  PERFORM public.log_audit_write('channel_send', 'channel_delivery', id::text, NULL,
    jsonb_build_object('channel', p_channel, 'report_key', p_report_key), NULL);
  RETURN jsonb_build_object('status', 'pending', 'delivery_id', id, 'channel', p_channel,
    'note', 'Queued for the channel adapter. No message is sent until the channel is connected in Connect.');
END $$;

CREATE OR REPLACE FUNCTION channel_test(p_channel text, p_target text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor();
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_target IS NULL OR char_length(btrim(p_target)) < 1 OR char_length(p_target) > 200 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/target', 'invalid', 'A target of 1 to 200 characters.')));
  END IF;
  RETURN public.channel_send(p_channel, 'test', p_target, 'Test message from the report delivery channel. Open the report in the app.');
END $$;

CREATE OR REPLACE FUNCTION channel_mark(p_id uuid, p_status text, p_error text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); row public.channel_deliveries%ROWTYPE;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'channel deliveries: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_status IS NULL OR p_status NOT IN ('sent', 'failed') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/status', 'invalid', 'sent or failed.')));
  END IF;
  SELECT * INTO row FROM public.channel_deliveries WHERE id = p_id FOR UPDATE;
  IF row.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  UPDATE public.channel_deliveries SET status = p_status, error = left(p_error, 500),
    sent_at = CASE WHEN p_status = 'sent' THEN clock_timestamp() ELSE sent_at END WHERE id = p_id;
  IF p_status = 'failed' THEN
    PERFORM public.log_system_write('error', 'notifications', 'channel delivery failed',
      jsonb_build_object('delivery_id', p_id, 'channel', row.channel, 'error', left(coalesce(p_error, ''), 300)), me, NULL);
    PERFORM public.notify_emit(ARRAY[me], 'channel_delivery_failed',
      'Delivery to ' || row.channel || ' failed',
      'A report delivery to ' || row.channel || ' failed for report ' || row.report_key || '. The other channels are unaffected.',
      NULL, NULL, NULL, NULL, 'none', NULL);
  END IF;
  RETURN jsonb_build_object('status', p_status, 'delivery_id', p_id);
END $$;

-- 5. reads and the recipient-to-channel link (own rows only)
CREATE OR REPLACE FUNCTION channel_deliveries_json(p_report_key text, p_limit integer DEFAULT 50) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor();
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object('report_key', p_report_key, 'items', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', id, 'channel', channel, 'recipient_key', recipient_key, 'kind', kind, 'status', status,
      'error', error, 'created_at', created_at, 'sent_at', sent_at)
    ORDER BY created_at DESC) FROM (SELECT * FROM public.channel_deliveries
      WHERE (p_report_key IS NULL OR report_key = p_report_key) ORDER BY created_at DESC LIMIT least(coalesce(p_limit, 50), 200)) s), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION channel_prefs_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor();
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object('items', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'channel', channel, 'target', target, 'enabled', enabled)
    ORDER BY channel) FROM public.channel_recipient_prefs WHERE user_id = me), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION channel_pref_save(p_channel text, p_target text, p_enabled boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor();
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_channel IS NULL OR p_channel NOT IN ('slack', 'teams', 'whatsapp') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/channel', 'invalid', 'slack, teams or whatsapp.')));
  END IF;
  IF p_target IS NULL OR char_length(btrim(p_target)) < 1 OR char_length(p_target) > 200 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/target', 'invalid', 'A target of 1 to 200 characters.')));
  END IF;
  INSERT INTO public.channel_recipient_prefs (user_id, channel, target, enabled, updated_at)
  VALUES (me, p_channel, p_target, coalesce(p_enabled, true), clock_timestamp())
  ON CONFLICT (user_id, channel) DO UPDATE SET target = EXCLUDED.target, enabled = EXCLUDED.enabled, updated_at = clock_timestamp();
  RETURN jsonb_build_object('channel', p_channel, 'target', p_target, 'enabled', coalesce(p_enabled, true));
END $$;

-- 6. data-reset decisions: deliveries are a log, recipient links are kept
DO $$
DECLARE def text; n text := '''data_reset_requests'', ''data_reset_request_files''';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('channel_deliveries' IN def) = 0 THEN
    IF position(n IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the request tables were not found'; END IF;
    EXECUTE replace(def, n, n || ', ''channel_deliveries''');
  END IF;
END $$;

DO $$
DECLARE def text; n text := '''settings'', ''nav_item_catalogue''';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('channel_recipient_prefs' IN def) = 0 THEN
    IF position(n IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the settings row was not found'; END IF;
    EXECUTE replace(def, n, n || ', ''channel_recipient_prefs''');
  END IF;
END $$;

-- 7. grants: the functions are the only way in
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['notifications_channels_json()', 'notifications_channel_cfg(text)',
    'admin_set_notifications_channels(boolean,jsonb,jsonb,jsonb,integer,jsonb,text,integer)',
    'channel_send(text,text,text,text)', 'channel_test(text,text)', 'channel_mark(uuid,text,text)',
    'channel_deliveries_json(text,integer)', 'channel_prefs_json()', 'channel_pref_save(text,text,boolean)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION notifications_channels_json(), notifications_channel_cfg(text),
      admin_set_notifications_channels(boolean, jsonb, jsonb, jsonb, integer, jsonb, text, integer),
      channel_send(text, text, text, text), channel_test(text, text), channel_mark(uuid, text, text),
      channel_deliveries_json(text, integer), channel_prefs_json(), channel_pref_save(text, text, boolean) TO pmis_app;
  END IF;
END $$;
