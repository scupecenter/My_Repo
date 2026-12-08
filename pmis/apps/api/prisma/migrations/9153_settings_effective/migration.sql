-- 9153_settings_effective (contract 0.15.9153): P-18 wiring, one central reader for every setting.
-- Mirror: db/sql/9153_settings_effective.sql (kept byte-identical).
--
-- 9152 added the layers (system, project, user, device) around the global `settings` table and an admin-only resolver. Nothing
-- read them yet: hundreds of SQL functions read `FROM settings WHERE key = ...` directly. This adds the one reader every
-- setting read goes through, with the same answer as today whenever no scoped value exists:
--   1. settings_layer_locked(key): the security-guarding keys. A user or device layer can never override them (a user or a
--      device must not loosen a gate); the system and project layers still can. Locked: security.*, logs.audit.*,
--      logs.integrity.*, logs.retention, *.retention_days, data_reset.*, ui.training_mode, workflow.structural_freeze.
--   2. A trigger on settings_scoped refuses a user or device row for a locked key (every writer, not only the admin door).
--   3. settings_effective_info(key): {found, value, scope, locked} for the caller, no admin right needed because it answers
--      only for the caller's own context. Context: the user is the verified actor (app_actor()); the device and the project
--      come from the optional session values app.device_id and app.project (empty when a job runs without one). Order as in
--      the 9152 resolver: user, device, project, global (the settings table), system. A locked key skips user and device.
--   4. settings_effective(key, default): the value only, or the default when no layer holds the key. With no actor, device or
--      project it is exactly the global row, so background jobs and every existing reader keep today's value.
-- No new table, role, permission key or grant on a table. The functions are owned by pmis_definer and executable by pmis_app
-- (they only read, and settings_scoped stays closed to pmis_app).

CREATE OR REPLACE FUNCTION settings_layer_locked(p_key text) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog, public AS $$
  SELECT p_key LIKE 'security.%' OR p_key LIKE 'logs.audit.%' OR p_key LIKE 'logs.integrity.%' OR p_key = 'logs.retention'
      OR p_key LIKE '%.retention_days' OR p_key LIKE 'data_reset.%' OR p_key = 'ui.training_mode' OR p_key = 'workflow.structural_freeze'
$$;

CREATE OR REPLACE FUNCTION settings_scoped_lock_check() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.scope IN ('user', 'device') AND public.settings_layer_locked(NEW.key) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/key', 'locked', 'this key guards security or retention: it can be set for the system or a project, never for one user or one device.')));
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS settings_scoped_lock_check ON settings_scoped;
CREATE TRIGGER settings_scoped_lock_check BEFORE INSERT OR UPDATE ON settings_scoped
  FOR EACH ROW EXECUTE FUNCTION settings_scoped_lock_check();

CREATE OR REPLACE FUNCTION settings_effective_info(p_key text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v jsonb;
  locked_ boolean := public.settings_layer_locked(p_key);
  u uuid := public.app_actor();
  d text := nullif(current_setting('app.device_id', true), '');
  p text := nullif(current_setting('app.project', true), '');
BEGIN
  IF NOT locked_ THEN
    IF u IS NOT NULL THEN
      SELECT value INTO v FROM public.settings_scoped WHERE key = p_key AND scope = 'user' AND scope_user = u;
      IF v IS NOT NULL THEN RETURN jsonb_build_object('found', true, 'value', v, 'scope', 'user', 'locked', false); END IF;
    END IF;
    IF d IS NOT NULL THEN
      SELECT value INTO v FROM public.settings_scoped WHERE key = p_key AND scope = 'device' AND scope_device = d;
      IF v IS NOT NULL THEN RETURN jsonb_build_object('found', true, 'value', v, 'scope', 'device', 'locked', false); END IF;
    END IF;
  END IF;
  IF p IS NOT NULL THEN
    SELECT value INTO v FROM public.settings_scoped WHERE key = p_key AND scope = 'project' AND scope_project = p;
    IF v IS NOT NULL THEN RETURN jsonb_build_object('found', true, 'value', v, 'scope', 'project', 'locked', locked_); END IF;
  END IF;
  SELECT value INTO v FROM public.settings WHERE key = p_key;
  IF v IS NOT NULL THEN RETURN jsonb_build_object('found', true, 'value', v, 'scope', 'global', 'locked', locked_); END IF;
  SELECT value INTO v FROM public.settings_scoped WHERE key = p_key AND scope = 'system';
  IF v IS NOT NULL THEN RETURN jsonb_build_object('found', true, 'value', v, 'scope', 'system', 'locked', locked_); END IF;
  RETURN jsonb_build_object('found', false, 'value', NULL, 'scope', NULL, 'locked', locked_);
END
$$;

CREATE OR REPLACE FUNCTION settings_effective(p_key text, p_default jsonb DEFAULT NULL) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT CASE WHEN (i ->> 'found')::boolean THEN i -> 'value' ELSE p_default END FROM (SELECT public.settings_effective_info(p_key) AS i) s
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['settings_layer_locked(text)', 'settings_scoped_lock_check()', 'settings_effective_info(text)', 'settings_effective(text,jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['settings_layer_locked(text)', 'settings_effective_info(text)', 'settings_effective(text,jsonb)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;
