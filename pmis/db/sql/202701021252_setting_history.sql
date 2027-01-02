-- 0940: History of every setting with a restore through the normal save (SL-4). Mirror: apps/api/prisma/migrations/202701021252_setting_history/migration.sql (kept byte-identical).
--
-- Additive. No new table: the history is the audit rows the saves of the settings already write (entity_type 'setting'). Reading needs the Settings screen (admin.settings view),
-- the same right as the screens. A restore is not written here: the screen sends the old value through the setting's own save (reason, step-up, If-Match, its own audit row), so
-- no right is widened. Keys that name a secret (secret, token, password) never appear. The Security tab shows its history and offers restore through the setting's own save, like every other tab.
--   1. Setting settings.history = {"enabled": true, "restore": true, "rows": 20}, guarded like 0402, with setting_history_value(), setting_history_state(), admin_set_setting_history().
--   2. setting_history(key, limit): the audit rows of one setting, newest first: who, when, why, the value before and after, the fields that changed.
SELECT set_config('app.region_ids', '*', true);

GRANT SELECT, INSERT, UPDATE ON settings TO sham_definer;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('settings.history', '{"enabled": true, "restore": true, "rows": 20}'::jsonb, 'SL-4 (0940): history of each setting and restore through the normal save. Changed only through admin_set_setting_history.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_setting_history ON settings;
DROP TRIGGER IF EXISTS b_settings_setting_history_update ON settings;
DROP TRIGGER IF EXISTS b_settings_setting_history_delete ON settings;
CREATE TRIGGER b_settings_setting_history BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'settings.history') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_setting_history_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'settings.history' OR NEW.key = 'settings.history') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_setting_history_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'settings.history') EXECUTE FUNCTION settings_guarded_keys();

CREATE OR REPLACE FUNCTION setting_history_value() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; r numeric;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'settings.history';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN v := '{}'::jsonb; END IF;
  r := CASE WHEN jsonb_typeof(v -> 'rows') = 'number' THEN (v ->> 'rows')::numeric END;
  RETURN jsonb_build_object(
    'enabled', coalesce(jsonb_typeof(v -> 'enabled') <> 'boolean' OR (v ->> 'enabled')::boolean, true),
    'restore', coalesce(jsonb_typeof(v -> 'restore') <> 'boolean' OR (v ->> 'restore')::boolean, true),
    'rows', CASE WHEN r = trunc(r) AND r BETWEEN 5 AND 200 THEN r::int ELSE 20 END);
END $$;

CREATE OR REPLACE FUNCTION setting_history_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'settings.history';
  RETURN public.setting_history_value() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('settings.history'),
    'can_edit', coalesce(public.app_actor_is_system_admin(), false));
END $$;

CREATE OR REPLACE FUNCTION admin_set_setting_history(p_enabled boolean, p_restore boolean, p_rows integer, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; before jsonb; clean jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin changes the history settings.'));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_enabled IS NULL THEN PERFORM public.wfe_err1('/enabled', 'required', 'Say whether the history is on.'); END IF;
  IF p_restore IS NULL THEN PERFORM public.wfe_err1('/restore', 'required', 'Say whether a restore is offered.'); END IF;
  IF p_rows IS NULL OR p_rows NOT BETWEEN 5 AND 200 THEN PERFORM public.wfe_err1('/rows', 'out_of_range', 'Use a value from 5 to 200.'); END IF;
  clean := jsonb_build_object('enabled', p_enabled, 'restore', p_restore, 'rows', p_rows);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('settings.history', '{"enabled": true, "restore": true, "rows": 20}'::jsonb, 'SL-4 (0940): history of each setting and restore through the normal save. Changed only through admin_set_setting_history.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'settings.history' FOR UPDATE;
  cur := public.setting_history_state();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before := public.setting_history_value();
  IF before = clean THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the history settings in force.'));
  END IF;
  UPDATE public.settings SET value = clean, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'settings.history';
  res := public.setting_history_state();
  PERFORM public.log_audit_write('setting_history_update', 'setting', 'settings.history', before, clean, btrim(p_reason));
  RETURN res;
END $$;

-- The rows of one setting, newest first. A key that names a secret returns no rows. The value is shown as the save wrote it (catalogue and version are not part of a value).
CREATE OR REPLACE FUNCTION setting_history(p_key text, p_limit integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.setting_history_value(); lim int; k text := btrim(coalesce(p_key, '')); items jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF k = '' OR char_length(k) > 120 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/key', 'invalid', 'Name one setting.')));
  END IF;
  lim := least(greatest(coalesce(p_limit, (cfg ->> 'rows')::int), 1), 200);
  IF NOT (cfg ->> 'enabled')::boolean OR k ~* '(secret|token|password)' THEN
    RETURN jsonb_build_object('key', k, 'enabled', (cfg ->> 'enabled')::boolean, 'restore', (cfg ->> 'restore')::boolean, 'items', '[]'::jsonb);
  END IF;
  SELECT coalesce(jsonb_agg(r ORDER BY (r ->> 'id')::bigint DESC), '[]'::jsonb) INTO items FROM (
    SELECT jsonb_build_object(
             'id', a.id,
             'at', a.at,
             'action', a.action,
             'setting', a.entity_id,
             'reason', a.reason,
             'actor', CASE WHEN a.actor_id IS NULL THEN NULL ELSE jsonb_build_object('id', a.actor_id, 'display_name', coalesce(u.display_name, ''), 'employee_id', nullif(btrim(u.employee_id), '')) END,
             'before', CASE WHEN jsonb_typeof(a.before) = 'object' THEN a.before - 'catalogue' - 'version' ELSE NULL END,
             'after', CASE WHEN jsonb_typeof(a.after) = 'object' THEN a.after - 'catalogue' - 'version' ELSE NULL END,
             'changes', coalesce((
               SELECT jsonb_agg(jsonb_build_object('field', f, 'before', b.value -> f, 'after', n.value -> f) ORDER BY f)
                 FROM (SELECT CASE WHEN jsonb_typeof(a.before) = 'object' THEN a.before - 'catalogue' - 'version' ELSE '{}'::jsonb END AS value) b,
                      (SELECT CASE WHEN jsonb_typeof(a.after) = 'object' THEN a.after - 'catalogue' - 'version' ELSE '{}'::jsonb END AS value) n,
                      LATERAL (SELECT jsonb_object_keys(b.value || n.value) AS f) ks
                WHERE (b.value -> f) IS DISTINCT FROM (n.value -> f)), '[]'::jsonb)) AS r
      FROM public.audit_log a LEFT JOIN public.users u ON u.id = a.actor_id
     WHERE a.entity_type = 'setting' AND a.entity_id = k
     ORDER BY a.id DESC LIMIT lim) q;
  RETURN jsonb_build_object('key', k, 'enabled', true, 'restore', (cfg ->> 'restore')::boolean, 'items', items);
END $$;

DO $$
BEGIN
  ALTER FUNCTION setting_history_value() OWNER TO sham_definer;
  ALTER FUNCTION setting_history_state() OWNER TO sham_definer;
  ALTER FUNCTION admin_set_setting_history(boolean, boolean, integer, text, integer) OWNER TO sham_definer;
  ALTER FUNCTION setting_history(text, integer) OWNER TO sham_definer;
  REVOKE ALL ON FUNCTION setting_history_value(), setting_history_state(), admin_set_setting_history(boolean, boolean, integer, text, integer), setting_history(text, integer) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION setting_history_value(), setting_history_state(), admin_set_setting_history(boolean, boolean, integer, text, integer), setting_history(text, integer) TO sham_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION setting_history_state(), admin_set_setting_history(boolean, boolean, integer, text, integer), setting_history(text, integer) TO sham_app;
    -- the restore GET reads the guarded settings through data_reset_cfg() (0146 granted it to the definer only); the app role needs EXECUTE for the direct call.
    GRANT EXECUTE ON FUNCTION data_reset_cfg() TO sham_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('setting_history_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'settings.history', 'read', 'setting_history_state', 'write', 'admin_set_setting_history', 'rows', 'setting_history', 'audit', jsonb_build_array('setting_history_update')),
        'SL-4: history of each setting and restore through the normal save (migration 0940).');
