-- 10281_report_instant_alerts: instant (event-driven) report alerts (C1-6), one mode of the notifications engine.
-- Mirror: db/sql/10281_report_instant_alerts.sql (kept byte-identical).
--
-- The scheduled alert engine is R1-3. This builds the instant side on top of it: system events (a measure value
-- changing, a gate decision, a risk escalation, an EVM threshold crossed) re-evaluate the linked alerts at once,
-- with no wait for the scheduled rhythm. A hit waits out its dwell (the condition must stay true), then fires once;
-- cooldown and mute stop repeats (Grafana-style), a per-recipient hourly rate limit caps the flow, and every hit is
-- written to the one report_alert_hits log (mode 'instant'), shared with the scheduled and condition modes.
--
--   * Setting reports.instant_alerts = {"version": 1, "enabled": false, "rate_limit_per_recipient_per_hour": 10,
--     "default_dwell_seconds": 60, "default_cooldown_seconds": 300}: OFF by default. Changed only through
--     admin_set_reports_instant_alerts (System Admin, reason, step-up, If-Match, audit).
--   * Table report_alert_hits: one row per evaluation that fired or waited (status active / pending / muted), with
--     the value at the time, the recipients and the time. LOG in data_reset_plan (a log, never deleted by hand).
--   * Table report_alert_subscriptions: who is subscribed to which alert key (own rows only). KEEP in data_reset_plan.
--   * Functions report_alert_evaluate / report_alert_hits_json / report_alert_hits_open_json (the live strip feed:
--     alert keys and states only, no recipients) / report_alert_mute / report_alert_subscribe / report_alert_unsubscribe.
--   * Delivery is through the one shared engine (notify_emit, kind report_alert_instant): an in-app push at once
--     plus the governed mail of the notifications unit. The engine's catalogue check still applies (an unknown kind
--     is logged loudly and still delivered while the module is ON).
SELECT set_config('app.region_ids', '*', true);

-- 1. the switch
INSERT INTO settings (key, value, description, updated_at)
VALUES ('reports.instant_alerts',
        '{"version": 1, "enabled": false, "rate_limit_per_recipient_per_hour": 10, "default_dwell_seconds": 60, "default_cooldown_seconds": 300}'::jsonb,
        'Instant report alerts (10281): the event-driven alert switch (off by default), the per-recipient hourly rate limit, the default dwell and the default cooldown. Changed only through admin_set_reports_instant_alerts.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_reports_instant_alerts ON settings;
DROP TRIGGER IF EXISTS b_settings_reports_instant_alerts_update ON settings;
DROP TRIGGER IF EXISTS b_settings_reports_instant_alerts_delete ON settings;
CREATE TRIGGER b_settings_reports_instant_alerts BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'reports.instant_alerts') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_reports_instant_alerts_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'reports.instant_alerts' OR NEW.key = 'reports.instant_alerts') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_reports_instant_alerts_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'reports.instant_alerts') EXECUTE FUNCTION settings_guarded_keys();

-- 2. the hits log and the subscriptions
-- The one report_alert_hits definition, identical in every alert mode (instant, scheduled, condition):
-- whichever mode lands first creates it, the others find the same table. Mode-specific columns stay
-- nullable; value is jsonb in every mode; delivery is through notify_emit, never a raw insert.
CREATE TABLE IF NOT EXISTS report_alert_hits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mode text NOT NULL DEFAULT 'instant' CHECK (mode IN ('instant', 'scheduled', 'condition')),
  alert_key text NULL,
  report_key text NULL,
  rule uuid NULL,
  target text NULL,
  condition_id uuid NULL,
  value jsonb NOT NULL DEFAULT '{}'::jsonb,
  previous_value numeric NULL,
  pct_change numeric NULL,
  matched jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'pending', 'muted', 'throttled', 'rate_limited', 'fired')),
  channels text NULL,
  channel text NULL,
  recipients jsonb NOT NULL DEFAULT '[]'::jsonb,
  evaluated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  fired_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  muted_until timestamptz NULL,
  note text NULL
);
CREATE INDEX IF NOT EXISTS report_alert_hits_key_idx ON report_alert_hits (alert_key, evaluated_at DESC);
CREATE INDEX IF NOT EXISTS report_alert_hits_report_idx ON report_alert_hits (report_key, evaluated_at DESC);
CREATE INDEX IF NOT EXISTS report_alert_hits_rule_idx ON report_alert_hits (rule, target, fired_at DESC);
CREATE INDEX IF NOT EXISTS report_alert_hits_condition ON report_alert_hits (condition_id, created_at DESC);
ALTER TABLE report_alert_hits ENABLE ROW LEVEL SECURITY;
ALTER TABLE report_alert_hits FORCE ROW LEVEL SECURITY;
ALTER TABLE report_alert_hits OWNER TO pmis_definer;
REVOKE ALL ON report_alert_hits FROM PUBLIC;
GRANT ALL ON report_alert_hits TO pmis_definer;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'report_alert_hits' AND policyname = 'report_alert_hits_door') THEN
    CREATE POLICY report_alert_hits_door ON report_alert_hits FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS report_alert_subscriptions (
  alert_key text NOT NULL,
  report_key text NOT NULL,
  user_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (alert_key, user_id)
);
CREATE INDEX IF NOT EXISTS report_alert_subscriptions_user_idx ON report_alert_subscriptions (user_id);
ALTER TABLE report_alert_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE report_alert_subscriptions FORCE ROW LEVEL SECURITY;
ALTER TABLE report_alert_subscriptions OWNER TO pmis_definer;
REVOKE ALL ON report_alert_subscriptions FROM PUBLIC;
GRANT ALL ON report_alert_subscriptions TO pmis_definer;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'report_alert_subscriptions' AND policyname = 'report_alert_subscriptions_door') THEN
    CREATE POLICY report_alert_subscriptions_door ON report_alert_subscriptions FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
END $$;

-- 3. the settings read and the admin write (same shape as the notifications module switch, 4919)
CREATE OR REPLACE FUNCTION reports_instant_alerts_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE settings.key = 'reports.instant_alerts';
  RETURN coalesce(s.value, '{"version": 0, "enabled": false, "rate_limit_per_recipient_per_hour": 10, "default_dwell_seconds": 60, "default_cooldown_seconds": 300}'::jsonb)
    || jsonb_build_object('updated_at', s.updated_at, 'updated_by', s.updated_by);
END $$;

CREATE OR REPLACE FUNCTION admin_set_reports_instant_alerts(p_enabled boolean, p_rate_limit integer, p_dwell integer, p_cooldown integer, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v int; old jsonb; nw jsonb;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'instant alerts: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  IF p_rate_limit IS NULL OR p_rate_limit < 1 OR p_rate_limit > 100 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/rate_limit_per_recipient_per_hour', 'invalid', '1 to 100.')));
  END IF;
  IF p_dwell IS NULL OR p_dwell < 0 OR p_dwell > 3600 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/default_dwell_seconds', 'invalid', '0 to 3600.')));
  END IF;
  IF p_cooldown IS NULL OR p_cooldown < 0 OR p_cooldown > 86400 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/default_cooldown_seconds', 'invalid', '0 to 86400.')));
  END IF;
  PERFORM 1 FROM public.settings WHERE key = 'reports.instant_alerts' FOR UPDATE;
  SELECT value INTO old FROM public.settings WHERE key = 'reports.instant_alerts';
  v := coalesce((old ->> 'version')::int, 0);
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  nw := jsonb_build_object('version', v + 1, 'enabled', p_enabled, 'rate_limit_per_recipient_per_hour', p_rate_limit,
    'default_dwell_seconds', p_dwell, 'default_cooldown_seconds', p_cooldown);
  UPDATE public.settings SET value = nw, updated_by = public.app_actor(), updated_at = now() WHERE key = 'reports.instant_alerts';
  PERFORM public.log_audit_write('reports_instant_alerts_update', 'setting', 'reports.instant_alerts', old, nw, btrim(p_reason));
  RETURN public.reports_instant_alerts_json();
END $$;

-- 4. the event-driven evaluation. The caller is a system-event listener (a measure value changing, a gate decision,
-- a risk escalation, an EVM threshold crossed) that already knows the condition holds; the dwell, cooldown, mute and
-- rate limit are enforced here, and the firing itself goes through the one shared engine (notify_emit).
CREATE OR REPLACE FUNCTION report_alert_evaluate(p_alert_key text, p_report_key text, p_value jsonb, p_title text, p_dwell_seconds integer DEFAULT NULL, p_cooldown_seconds integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.reports_instant_alerts_json(); me uuid := public.app_actor();
  dwell int; cool int; last_hit public.report_alert_hits%ROWTYPE; subs uuid[]; u uuid; kept uuid[] := '{}';
  n int; hit public.report_alert_hits%ROWTYPE;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_alert_key IS NULL OR char_length(btrim(p_alert_key)) < 1 OR char_length(p_alert_key) > 120 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/alert_key', 'invalid', 'An alert key of 1 to 120 characters.')));
  END IF;
  IF p_report_key IS NULL OR char_length(btrim(p_report_key)) < 1 OR char_length(p_report_key) > 120 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/report_key', 'invalid', 'A report key of 1 to 120 characters.')));
  END IF;
  IF p_title IS NULL OR char_length(btrim(p_title)) < 1 OR char_length(p_title) > 200 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/title', 'invalid', 'A title of 1 to 200 characters.')));
  END IF;
  IF NOT coalesce((cfg ->> 'enabled')::boolean, false) THEN
    RETURN jsonb_build_object('status', 'disabled', 'alert_key', p_alert_key);
  END IF;
  dwell := coalesce(p_dwell_seconds, (cfg ->> 'default_dwell_seconds')::int, 60);
  cool := coalesce(p_cooldown_seconds, (cfg ->> 'default_cooldown_seconds')::int, 300);
  IF dwell < 0 OR dwell > 3600 OR cool < 0 OR cool > 86400 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/dwell_seconds', 'invalid', 'Dwell 0 to 3600, cooldown 0 to 86400.')));
  END IF;
  SELECT * INTO last_hit FROM public.report_alert_hits WHERE alert_key = p_alert_key ORDER BY evaluated_at DESC LIMIT 1;
  -- muted: the alert stays quiet until muted_until, and the evaluation is logged as muted
  IF last_hit.id IS NOT NULL AND last_hit.muted_until IS NOT NULL AND last_hit.muted_until > now() THEN
    INSERT INTO public.report_alert_hits (mode, alert_key, report_key, value, status, muted_until, note)
    VALUES ('instant', p_alert_key, p_report_key, coalesce(p_value, '{}'::jsonb), 'muted', last_hit.muted_until, 'muted until ' || last_hit.muted_until::text)
    RETURNING * INTO hit;
    RETURN jsonb_build_object('status', 'muted', 'alert_key', p_alert_key, 'muted_until', last_hit.muted_until, 'hit_id', hit.id);
  END IF;
  -- cooldown: a hit that fired recently is not fired again
  IF last_hit.id IS NOT NULL AND last_hit.status = 'active' AND last_hit.evaluated_at > now() - make_interval(secs => cool) THEN
    INSERT INTO public.report_alert_hits (mode, alert_key, report_key, value, status, note)
    VALUES ('instant', p_alert_key, p_report_key, coalesce(p_value, '{}'::jsonb), 'throttled', 'cooldown')
    RETURNING * INTO hit;
    RETURN jsonb_build_object('status', 'throttled', 'alert_key', p_alert_key, 'hit_id', hit.id);
  END IF;
  -- dwell: the condition must stay true for the dwell; the first evaluation opens a pending hit, a later
  -- evaluation inside the dwell stays pending, and only an evaluation after the dwell fires
  IF dwell > 0 THEN
    IF last_hit.id IS NULL OR last_hit.status <> 'pending' THEN
      INSERT INTO public.report_alert_hits (mode, alert_key, report_key, value, status, note)
      VALUES ('instant', p_alert_key, p_report_key, coalesce(p_value, '{}'::jsonb), 'pending', 'dwell ' || dwell || 's')
      RETURNING * INTO hit;
      RETURN jsonb_build_object('status', 'pending', 'alert_key', p_alert_key, 'hit_id', hit.id, 'dwell_seconds', dwell);
    ELSIF last_hit.evaluated_at > now() - make_interval(secs => dwell) THEN
      RETURN jsonb_build_object('status', 'pending', 'alert_key', p_alert_key, 'hit_id', last_hit.id, 'dwell_seconds', dwell);
    END IF;
  END IF;
  -- fire: the subscribers, minus anyone over the hourly rate limit (counted on the shared engine's rows)
  SELECT coalesce(array_agg(user_id), '{}') INTO subs FROM public.report_alert_subscriptions WHERE alert_key = p_alert_key;
  FOREACH u IN ARRAY subs LOOP
    SELECT count(*) INTO n FROM public.notifications
    WHERE user_id = u AND kind = 'report_alert_instant' AND created_at > now() - interval '1 hour';
    IF n < coalesce((cfg ->> 'rate_limit_per_recipient_per_hour')::int, 10) THEN kept := kept || u; END IF;
  END LOOP;
  IF coalesce(cardinality(kept), 0) = 0 AND coalesce(cardinality(subs), 0) > 0 THEN
    INSERT INTO public.report_alert_hits (mode, alert_key, report_key, value, status, note)
    VALUES ('instant', p_alert_key, p_report_key, coalesce(p_value, '{}'::jsonb), 'rate_limited', 'every subscriber is over the hourly rate limit')
    RETURNING * INTO hit;
    RETURN jsonb_build_object('status', 'rate_limited', 'alert_key', p_alert_key, 'hit_id', hit.id);
  END IF;
  INSERT INTO public.report_alert_hits (alert_key, report_key, value, status, recipients)
  VALUES ('instant', p_alert_key, p_report_key, coalesce(p_value, '{}'::jsonb), 'active', to_jsonb(kept))
  RETURNING * INTO hit;
  IF coalesce(cardinality(kept), 0) > 0 THEN
    PERFORM public.notify_emit(kept, 'report_alert_instant', p_title,
      'Instant alert ' || p_alert_key || ' fired on report ' || p_report_key || '.',
      '/reports?alert=' || p_alert_key, NULL, NULL, NULL, 'none', NULL);
  END IF;
  PERFORM public.log_audit_write('report_alert_hit', 'report_alert', p_alert_key,
    NULL, jsonb_build_object('hit_id', hit.id, 'report_key', p_report_key, 'recipients', cardinality(kept)), NULL);
  RETURN jsonb_build_object('status', 'active', 'alert_key', p_alert_key, 'hit_id', hit.id, 'recipients', cardinality(kept));
END $$;

-- 5. reads: the hits log for one report, and the live strip feed (alert keys and states only, no recipients)
CREATE OR REPLACE FUNCTION report_alert_hits_json(p_report_key text, p_limit integer DEFAULT 50) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor();
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_report_key IS NULL OR char_length(btrim(p_report_key)) < 1 OR char_length(p_report_key) > 120 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/report_key', 'invalid', 'A report key of 1 to 120 characters.')));
  END IF;
  RETURN jsonb_build_object('report_key', p_report_key, 'items', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', id, 'alert_key', alert_key, 'value', value, 'status', status, 'recipients', recipients,
      'evaluated_at', evaluated_at, 'muted_until', muted_until, 'note', note)
    ORDER BY evaluated_at DESC) FROM (SELECT * FROM public.report_alert_hits WHERE report_key = p_report_key ORDER BY evaluated_at DESC LIMIT least(coalesce(p_limit, 50), 200)) s), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION report_alert_hits_open_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('items', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'alert_key', alert_key, 'report_key', report_key, 'status', status, 'evaluated_at', evaluated_at, 'muted_until', muted_until)
    ORDER BY evaluated_at DESC) FROM (SELECT DISTINCT ON (alert_key) * FROM public.report_alert_hits ORDER BY alert_key, evaluated_at DESC) s), '[]'::jsonb))
$$;

-- 6. mute and subscriptions (own rows only; mute is audited)
CREATE OR REPLACE FUNCTION report_alert_mute(p_alert_key text, p_until timestamptz, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); last_hit public.report_alert_hits%ROWTYPE;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_alert_key IS NULL OR char_length(btrim(p_alert_key)) < 1 OR char_length(p_alert_key) > 120 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/alert_key', 'invalid', 'An alert key of 1 to 120 characters.')));
  END IF;
  IF p_until IS NULL OR p_until <= now() OR p_until > now() + interval '30 days' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/muted_until', 'invalid', 'A future instant within 30 days.')));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO last_hit FROM public.report_alert_hits WHERE alert_key = p_alert_key ORDER BY evaluated_at DESC LIMIT 1;
  IF last_hit.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  UPDATE public.report_alert_hits SET muted_until = p_until WHERE id = last_hit.id;
  PERFORM public.log_audit_write('report_alert_mute', 'report_alert', p_alert_key,
    jsonb_build_object('muted_until', last_hit.muted_until), jsonb_build_object('muted_until', p_until), btrim(p_reason));
  RETURN jsonb_build_object('status', 'muted', 'alert_key', p_alert_key, 'muted_until', p_until);
END $$;

CREATE OR REPLACE FUNCTION report_alert_subscribe(p_alert_key text, p_report_key text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor();
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_alert_key IS NULL OR char_length(btrim(p_alert_key)) < 1 OR char_length(p_alert_key) > 120
     OR p_report_key IS NULL OR char_length(btrim(p_report_key)) < 1 OR char_length(p_report_key) > 120 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/alert_key', 'invalid', 'Keys of 1 to 120 characters.')));
  END IF;
  INSERT INTO public.report_alert_subscriptions (alert_key, report_key, user_id) VALUES (p_alert_key, p_report_key, me)
  ON CONFLICT (alert_key, user_id) DO NOTHING;
  RETURN jsonb_build_object('subscribed', true, 'alert_key', p_alert_key);
END $$;

CREATE OR REPLACE FUNCTION report_alert_unsubscribe(p_alert_key text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor();
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  DELETE FROM public.report_alert_subscriptions WHERE alert_key = p_alert_key AND user_id = me;
  RETURN jsonb_build_object('subscribed', false, 'alert_key', p_alert_key);
END $$;

-- 7. data-reset decisions: hits are a log, subscriptions are kept (like a saved view)
DO $$
DECLARE def text; n text := '''data_reset_requests'', ''data_reset_request_files''';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('report_alert_hits' IN def) = 0 THEN
    IF position(n IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the request tables were not found'; END IF;
    EXECUTE replace(def, n, n || ', ''report_alert_hits''');
  END IF;
END $$;

DO $$
DECLARE def text; n text := '''settings'', ''nav_item_catalogue''';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('report_alert_subscriptions' IN def) = 0 THEN
    IF position(n IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the settings row was not found'; END IF;
    EXECUTE replace(def, n, n || ', ''report_alert_subscriptions''');
  END IF;
END $$;

-- 8. grants: the functions are the only way in
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['reports_instant_alerts_json()', 'admin_set_reports_instant_alerts(boolean,integer,integer,integer,text,integer)',
    'report_alert_evaluate(text,text,jsonb,text,integer,integer)', 'report_alert_hits_json(text,integer)',
    'report_alert_hits_open_json()', 'report_alert_mute(text,timestamptz,text)',
    'report_alert_subscribe(text,text)', 'report_alert_unsubscribe(text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION reports_instant_alerts_json(), admin_set_reports_instant_alerts(boolean, integer, integer, integer, text, integer),
      report_alert_evaluate(text, text, jsonb, text, integer, integer), report_alert_hits_json(text, integer),
      report_alert_hits_open_json(), report_alert_mute(text, timestamptz, text),
      report_alert_subscribe(text, text), report_alert_unsubscribe(text) TO pmis_app;
  END IF;
END $$;

-- The kind joins the governed catalogue, so the type x method matrix governs it like every other type.
DO $$
DECLARE def text; anchor text := E'\n  ) AS t(ord, code, category, label_en, label_ar, kind, recipients, admins_only, mandatory, immediate, email)';
BEGIN
  def := pg_get_functiondef('public.notif_catalogue()'::regprocedure);
  IF position('''report_alert_instant''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'notif_catalogue(): the end of the type list was not found'; END IF;
    EXECUTE replace(def, anchor, E',\n    (90, ''report_alert_instant'', ''reports'', ''Instant report alert'', ''تنبيه تقرير فوري'', ''report_alert_instant'', ARRAY[''holder''], false, false, true, false)' || anchor);
  END IF;
END $$;
