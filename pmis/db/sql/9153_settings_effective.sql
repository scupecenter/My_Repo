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
--   3. settings_effective_info(key, project, device): {found, value, scope, locked}. The user is always the verified actor
--      (app_actor(), from the signed session context). The project and the device are NEVER read from a session value, because
--      any connection can set one (the P-M11 class); they are arguments that trusted code passes after deriving them from data
--      (a record's project, the verified device). Order as in the 9152 resolver: user, device, project, global (the settings
--      table), system. A locked key skips user and device. Executable by the definer role only.
--   4. settings_effective(key, default): the value only, for the actor, no project and no device: with no actor it is exactly
--      the global row, so background jobs and every existing reader keep today's value. SECURITY DEFINER, executable by sham_app.
--   5. settings_effective_at(key, default, project, device): the same with an explicit project and device, for trusted code.
--      Executable by the definer role only.
-- No new table, role, permission key or grant on a table. The functions are owned by pmis_definer and executable by sham_app
-- (it only reads, and settings_scoped stays closed to sham_app; the explicit project and device variants are definer only).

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

CREATE OR REPLACE FUNCTION settings_effective_info(p_key text, p_project text DEFAULT NULL, p_device text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v jsonb;
  locked_ boolean := public.settings_layer_locked(p_key);
  u uuid := public.app_actor();
  d text := nullif(btrim(coalesce(p_device, '')), '');
  p text := nullif(btrim(coalesce(p_project, '')), '');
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

CREATE OR REPLACE FUNCTION settings_effective_at(p_key text, p_default jsonb, p_project text, p_device text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT CASE WHEN (i ->> 'found')::boolean THEN i -> 'value' ELSE p_default END FROM (SELECT public.settings_effective_info(p_key, p_project, p_device) AS i) s
$$;

-- Door rule: the scoped layers are only answered inside a verified session. Proof, any one of: a signed-in actor (app_actor()), a signed
-- job context (app_ctx_via() = 'job'), any other signed API context (the public pages and the sign-in path run with a signed context and no
-- actor), or a migrator session (app_ctx_legacy(), migrations and tests). A bare application connection with no signed context (the session
-- guard's load, the ops-limits refresh, a direct service call) gets exactly the global row: it could read the settings table directly before
-- this migration and keeps that right, and a user, device, project or system value never leaks into a context-less read.
CREATE OR REPLACE FUNCTION settings_effective(p_key text, p_default jsonb DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_via() IS DISTINCT FROM 'job' AND public.app_ctx() IS NULL AND NOT public.app_ctx_legacy() THEN
    RETURN coalesce((SELECT s.value FROM public.settings s WHERE s.key = p_key), p_default);
  END IF;
  RETURN public.settings_effective_at(p_key, p_default, NULL, NULL);
END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['settings_layer_locked(text)', 'settings_scoped_lock_check()', 'settings_effective_info(text,text,text)', 'settings_effective_at(text,jsonb,text,text)', 'settings_effective(text,jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    FOREACH f IN ARRAY ARRAY['settings_layer_locked(text)', 'settings_effective(text,jsonb)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f);
    END LOOP;
  END IF;
END $$;
