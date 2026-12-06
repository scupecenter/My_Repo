-- 0894: scheduled maintenance window with a banner (N-108, announce part; part of the security section). Sign-in blocking is a
-- separate later change with its own switch; this migration only announces.
--
-- WHY. Before maintenance the users should know early: a calm banner on every screen from the moment the window is set until it
-- has passed, and optionally an announcement to everyone. Nothing is blocked, no sign-in changes.
--
-- WHAT THIS ADDS. A guarded setting ops.maintenance_window = {"starts_at": null, "ends_at": null, "text_en": "", "text_ar": ""}
-- (like 0829). Everyone signed in reads it; only a System Admin changes it.
--   1. maintenance_window_value(): the sanitised value (a wrong shape reads as "no window").
--   2. maintenance_window_state(): the read door (value, show, version, can_edit, updated_by, updated_at). `show` is true from
--      the save until ends_at has passed; a cleared window (both times null) never shows.
--   3. admin_set_maintenance_window(p_starts, p_ends, p_text_en, p_text_ar, p_reason, p_version): System Admin only, reason of 3+
--      characters, If-Match, texts of 200 characters at most, both times null or ends after starts (422 otherwise), one audit row
--      maintenance_window_update with before and after. The step-up is enforced by the API (PUT /settings/maintenance-window).
--      The announcement itself is sent by the API through the existing ann_send when the admin asks for it, so the announce path
--      and its audit stay the ones of the Announcements screen.
-- No table, no permission change, no block. Additive.
SELECT set_config('app.region_ids', '*', true);

GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('ops.maintenance_window', '{"starts_at": null, "ends_at": null, "text_en": "", "text_ar": ""}'::jsonb,
        'N-108 (0894): scheduled maintenance window for the banner and the announcement. Changed only through admin_set_maintenance_window.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_maintenance_window ON settings;
DROP TRIGGER IF EXISTS b_settings_maintenance_window_update ON settings;
DROP TRIGGER IF EXISTS b_settings_maintenance_window_delete ON settings;
CREATE TRIGGER b_settings_maintenance_window BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'ops.maintenance_window') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_maintenance_window_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'ops.maintenance_window' OR NEW.key = 'ops.maintenance_window') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_maintenance_window_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'ops.maintenance_window') EXECUTE FUNCTION settings_guarded_keys();

CREATE OR REPLACE FUNCTION maintenance_window_value() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'ops.maintenance_window';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN v := '{}'::jsonb; END IF;
  RETURN jsonb_build_object(
    'starts_at', CASE WHEN jsonb_typeof(v -> 'starts_at') = 'string' THEN to_jsonb(left(v ->> 'starts_at', 40)) ELSE 'null'::jsonb END,
    'ends_at', CASE WHEN jsonb_typeof(v -> 'ends_at') = 'string' THEN to_jsonb(left(v ->> 'ends_at', 40)) ELSE 'null'::jsonb END,
    'text_en', CASE WHEN jsonb_typeof(v -> 'text_en') = 'string' THEN left(v ->> 'text_en', 200) ELSE '' END,
    'text_ar', CASE WHEN jsonb_typeof(v -> 'text_ar') = 'string' THEN left(v ->> 'text_ar', 200) ELSE '' END);
END $$;

CREATE OR REPLACE FUNCTION maintenance_window_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; c jsonb := public.maintenance_window_value(); starts timestamptz; ends timestamptz;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'ops.maintenance_window';
  BEGIN
    starts := nullif(c ->> 'starts_at', '')::timestamptz;
    ends := nullif(c ->> 'ends_at', '')::timestamptz;
  EXCEPTION WHEN OTHERS THEN
    starts := NULL; ends := NULL;
  END;
  RETURN jsonb_build_object(
    'starts_at', CASE WHEN starts IS NULL THEN 'null'::jsonb ELSE to_jsonb(starts) END,
    'ends_at', CASE WHEN ends IS NULL THEN 'null'::jsonb ELSE to_jsonb(ends) END,
    'text_en', c -> 'text_en',
    'text_ar', c -> 'text_ar',
    'show', starts IS NOT NULL AND ends IS NOT NULL AND clock_timestamp() < ends,
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('ops.maintenance_window'),
    'can_edit', coalesce(public.app_actor_is_system_admin(), false));
END $$;

CREATE OR REPLACE FUNCTION admin_set_maintenance_window(p_starts timestamptz, p_ends timestamptz, p_text_en text, p_text_ar text, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; before_cfg jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin changes the maintenance window.'));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF (p_starts IS NULL) <> (p_ends IS NULL) THEN PERFORM public.wfe_err1('/ends_at', 'required', 'Set both times or neither.'); END IF;
  IF p_starts IS NOT NULL AND p_ends <= p_starts THEN PERFORM public.wfe_err1('/ends_at', 'invalid_order', 'The end is after the start.'); END IF;
  IF char_length(coalesce(p_text_en, '')) > 200 THEN PERFORM public.wfe_err1('/text_en', 'too_long', '200 characters at most.'); END IF;
  IF char_length(coalesce(p_text_ar, '')) > 200 THEN PERFORM public.wfe_err1('/text_ar', 'too_long', '200 characters at most.'); END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('ops.maintenance_window', '{"starts_at": null, "ends_at": null, "text_en": "", "text_ar": ""}'::jsonb,
          'N-108 (0894): scheduled maintenance window for the banner and the announcement. Changed only through admin_set_maintenance_window.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'ops.maintenance_window' FOR UPDATE;
  cur := public.maintenance_window_state();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before_cfg := public.maintenance_window_value();
  IF before_cfg = jsonb_build_object('starts_at', CASE WHEN p_starts IS NULL THEN 'null'::jsonb ELSE to_jsonb(p_starts) END,
                                     'ends_at', CASE WHEN p_ends IS NULL THEN 'null'::jsonb ELSE to_jsonb(p_ends) END,
                                     'text_en', coalesce(p_text_en, ''), 'text_ar', coalesce(p_text_ar, '')) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This is already the maintenance window in force.'));
  END IF;
  UPDATE public.settings
     SET value = jsonb_build_object('starts_at', CASE WHEN p_starts IS NULL THEN 'null'::jsonb ELSE to_jsonb(p_starts) END,
                                    'ends_at', CASE WHEN p_ends IS NULL THEN 'null'::jsonb ELSE to_jsonb(p_ends) END,
                                    'text_en', coalesce(p_text_en, ''), 'text_ar', coalesce(p_text_ar, '')),
         updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'ops.maintenance_window';
  res := public.maintenance_window_state();
  PERFORM public.log_audit_write('maintenance_window_update', 'setting', 'ops.maintenance_window',
    before_cfg, public.maintenance_window_value(), btrim(p_reason));
  RETURN res;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['maintenance_window_value()', 'maintenance_window_state()', 'admin_set_maintenance_window(timestamptz,timestamptz,text,text,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION maintenance_window_state(), admin_set_maintenance_window(timestamptz, timestamptz, text, text, text, integer) TO pmis_app;
    REVOKE ALL ON FUNCTION maintenance_window_value() FROM pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('maintenance_window_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'ops.maintenance_window', 'starts_at', 'null'::jsonb, 'ends_at', 'null'::jsonb,
          'read', 'maintenance_window_state', 'write', 'admin_set_maintenance_window', 'audit', jsonb_build_array('maintenance_window_update')),
        'N-108 (0894): scheduled maintenance window with a banner, announcing only; no sign-in block.');
