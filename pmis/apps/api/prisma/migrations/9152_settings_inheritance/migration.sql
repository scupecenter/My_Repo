-- 9152_settings_inheritance (contract 0.15.9152): P-18, settings inheritance system > global > project > user.
-- Mirror: db/sql/9152_settings_inheritance.sql (kept byte-identical).
--
-- Today the `settings` table is one flat global layer: every reader reads the same value, and a user, a project or a device
-- cannot differ. This adds the layers around it without moving a single existing row:
--   1. The table `settings_scoped`: one row per key and scope owner. Scopes: `system` (the platform default, no owner),
--      `project` (a project code; no foreign key yet — `projects` does not exist on main, it binds to projects.code once
--      #2488 merges), `user` (a user id), `device` (a device id, the same identifier the new-device gate uses). The `global`
--      layer stays the `settings` table itself, so every existing reader and writer is unchanged.
--   2. settings_resolve(key, project, user, device): the effective value and the scope it won at. Precedence: user, then
--      device, then project, then global (the settings table), then system. A device override beats the project default but
--      never the user's own choice.
--   3. settings_scoped_list(scope, project, user, device): the rows of one list (admin, user, device or multi-project).
--   4. admin_save_scoped_setting / admin_delete_scoped_setting: the guarded writes (admin.settings edit, reason, audited
--      `scoped_setting_update` / `scoped_setting_delete`). The `global` layer is deliberately not writable here: global values
--      stay owned by the existing per-setting doors, so no door can silently rewrite a setting another screen owns.
-- Row-level security mirrors the reference tables: on and forced; every row stays readable by every role, writes are the
-- migration role only (`rls_seed_write`). The doors run as pmis_definer (BYPASSRLS), so they are unaffected. No permission,
-- role or grant change; pmis_app has no right on the new table at all (the doors are the only way in). The definer role
-- holds SELECT, INSERT, UPDATE, DELETE on the table so the doors (owned by pmis_definer) can read and write it.

CREATE TABLE IF NOT EXISTS settings_scoped (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key text NOT NULL,
  scope text NOT NULL CHECK (scope IN ('system', 'project', 'user', 'device')),
  scope_project text,
  scope_user uuid REFERENCES users (id) ON DELETE CASCADE ON UPDATE CASCADE,
  scope_device text,
  value jsonb NOT NULL,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (
    (scope = 'system' AND scope_project IS NULL AND scope_user IS NULL AND scope_device IS NULL)
    OR (scope = 'project' AND scope_project IS NOT NULL AND scope_user IS NULL AND scope_device IS NULL)
    OR (scope = 'user' AND scope_user IS NOT NULL AND scope_project IS NULL AND scope_device IS NULL)
    OR (scope = 'device' AND scope_device IS NOT NULL AND scope_project IS NULL AND scope_user IS NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS settings_scoped_system_idx ON settings_scoped (key, scope) WHERE scope = 'system';
CREATE UNIQUE INDEX IF NOT EXISTS settings_scoped_project_idx ON settings_scoped (key, scope, scope_project) WHERE scope = 'project';
CREATE UNIQUE INDEX IF NOT EXISTS settings_scoped_user_idx ON settings_scoped (key, scope, scope_user) WHERE scope = 'user';
CREATE UNIQUE INDEX IF NOT EXISTS settings_scoped_device_idx ON settings_scoped (key, scope, scope_device) WHERE scope = 'device';
CREATE INDEX IF NOT EXISTS settings_scoped_key_idx ON settings_scoped (key);

-- Row-level security: on and forced. The API role (pmis_app) has no direct right on this table: it reads and writes only through the
-- doors below (owner pmis_definer, which bypasses row security), and each door checks the System Admin right itself. The only other
-- readers are the owner of the data reset (KEEP decision) and the definer. Writes by the migration role only (rls_seed_write).
ALTER TABLE settings_scoped ENABLE ROW LEVEL SECURITY;
ALTER TABLE settings_scoped FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS settings_scoped_read ON settings_scoped;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    EXECUTE 'CREATE POLICY settings_scoped_read ON settings_scoped FOR SELECT TO pmis_definer, pmis_reset_owner USING (true)';
  ELSE
    EXECUTE 'CREATE POLICY settings_scoped_read ON settings_scoped FOR SELECT TO pmis_definer USING (true)';
  END IF;
END $$;
DROP POLICY IF EXISTS rls_seed_write ON settings_scoped;
CREATE POLICY rls_seed_write ON settings_scoped FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());

-- data reset (0152): scoped settings are configuration (KEEP). data_reset_plan() is patched in place and idempotently.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''settings_scoped''' IN def) = 0 THEN
    IF position('''link_triggers''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    def := replace(def, '''link_triggers''', '''link_triggers'', ''settings_scoped''');
  END IF;
  EXECUTE def;
END $$;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    GRANT SELECT, UPDATE ON public.settings_scoped TO pmis_reset_owner;
  END IF;
END $$;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON settings_scoped FROM pmis_app;
  END IF;
END $$;

-- The doors run as pmis_definer, so the definer needs direct table rights (without it the API hits
-- "permission denied for table settings_scoped"). pmis_app takes nothing.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.settings_scoped TO pmis_definer;

-- The resolver. p_project is a project code, p_user a user id, p_device a device id; any of them may be NULL, in which case
-- that layer is skipped. Returns {found, value, scope}; scope is one of user, device, project, global, system, or null.
CREATE OR REPLACE FUNCTION settings_resolve(p_key text, p_project text DEFAULT NULL, p_user uuid DEFAULT NULL, p_device text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v jsonb;
BEGIN
  IF NOT (public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'settings lists: System Admin or a delegation covering admin.settings required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_user IS NOT NULL THEN
    SELECT value INTO v FROM public.settings_scoped WHERE key = p_key AND scope = 'user' AND scope_user = p_user;
    IF v IS NOT NULL THEN RETURN jsonb_build_object('found', true, 'value', v, 'scope', 'user'); END IF;
  END IF;
  IF p_device IS NOT NULL THEN
    SELECT value INTO v FROM public.settings_scoped WHERE key = p_key AND scope = 'device' AND scope_device = p_device;
    IF v IS NOT NULL THEN RETURN jsonb_build_object('found', true, 'value', v, 'scope', 'device'); END IF;
  END IF;
  IF p_project IS NOT NULL THEN
    SELECT value INTO v FROM public.settings_scoped WHERE key = p_key AND scope = 'project' AND scope_project = p_project;
    IF v IS NOT NULL THEN RETURN jsonb_build_object('found', true, 'value', v, 'scope', 'project'); END IF;
  END IF;
  SELECT value INTO v FROM public.settings WHERE key = p_key;
  IF v IS NOT NULL THEN RETURN jsonb_build_object('found', true, 'value', v, 'scope', 'global'); END IF;
  SELECT value INTO v FROM public.settings_scoped WHERE key = p_key AND scope = 'system';
  IF v IS NOT NULL THEN RETURN jsonb_build_object('found', true, 'value', v, 'scope', 'system'); END IF;
  RETURN jsonb_build_object('found', false, 'value', NULL, 'scope', NULL);
END
$$;

-- One list: the rows of a scope, newest first. Scope `global` lists the settings table itself.
CREATE OR REPLACE FUNCTION settings_scoped_list(p_scope text, p_project text DEFAULT NULL, p_user uuid DEFAULT NULL, p_device text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE out_ jsonb;
BEGIN
  IF NOT (public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'settings lists: System Admin or a delegation covering admin.settings required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_scope = 'global' THEN
    SELECT jsonb_build_object('scope', 'global', 'items', coalesce(jsonb_agg(jsonb_build_object(
      'key', key, 'value', value, 'updated_at', updated_at,
      'updated_by', updated_by) ORDER BY key), '[]'::jsonb))
    INTO out_ FROM public.settings;
    RETURN out_;
  END IF;
  IF p_scope NOT IN ('system', 'project', 'user', 'device') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/scope', 'invalid', 'scope is system, global, project, user or device.')));
  END IF;
  SELECT jsonb_build_object('scope', p_scope, 'items', coalesce(jsonb_agg(jsonb_build_object(
    'key', key, 'value', value,
    'scope_project', scope_project, 'scope_user', scope_user, 'scope_device', scope_device,
    'updated_at', updated_at, 'updated_by', updated_by) ORDER BY key), '[]'::jsonb))
  INTO out_ FROM public.settings_scoped
  WHERE scope = p_scope
    AND (p_scope <> 'project' OR scope_project = p_project)
    AND (p_scope <> 'user' OR scope_user = p_user)
    AND (p_scope <> 'device' OR scope_device = p_device);
  RETURN out_;
END
$$;

-- Guarded write: save one scoped value (admin.settings edit for all regions, reason, audited `scoped_setting_update`).
-- The global layer is not writable here: it stays owned by the existing per-setting doors.
CREATE OR REPLACE FUNCTION admin_save_scoped_setting(p_key text, p_scope text, p_project text, p_user uuid, p_device text, p_value jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE key_ text := btrim(coalesce(p_key, '')); before jsonb; after jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF key_ = '' OR length(key_) > 128 OR key_ !~ '^[a-z][a-z0-9._-]*$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/key', 'invalid', 'key is lowercase letters, digits, . - and _, 128 characters at most.')));
  END IF;
  IF p_scope = 'global' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/scope', 'invalid', 'the global layer is owned by the existing per-setting doors, not by this one.')));
  END IF;
  IF p_scope NOT IN ('system', 'project', 'user', 'device') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/scope', 'invalid', 'scope is system, project, user or device.')));
  END IF;
  IF p_value IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/value', 'required', 'value is required; delete the row to clear it.')));
  END IF;
  IF (p_scope = 'system' AND (p_project IS NOT NULL OR p_user IS NOT NULL OR p_device IS NOT NULL))
     OR (p_scope = 'project' AND (p_user IS NOT NULL OR p_device IS NOT NULL))
     OR (p_scope = 'user' AND (p_project IS NOT NULL OR p_device IS NOT NULL))
     OR (p_scope = 'device' AND (p_project IS NOT NULL OR p_user IS NOT NULL)) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/scope', 'invalid', 'a scope takes only its own owner: system none, project a project, user a user, device a device.')));
  END IF;
  IF p_scope = 'project' AND (p_project IS NULL OR btrim(p_project) = '' OR length(btrim(p_project)) > 32 OR btrim(p_project) !~ '^[A-Za-z0-9][A-Za-z0-9 _-]*$') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/project', 'invalid', 'project is a project code, 2 to 32 characters.')));
  END IF;
  IF p_scope = 'user' AND (p_user IS NULL OR NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_user)) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/user', 'not_found', 'no user with this id.')));
  END IF;
  IF p_scope = 'device' AND (p_device IS NULL OR btrim(p_device) = '' OR length(btrim(p_device)) > 128) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/device', 'invalid', 'device is a device id, 128 characters at most.')));
  END IF;
  SELECT jsonb_build_object('value', value) INTO before FROM public.settings_scoped
  WHERE key = key_ AND scope = p_scope
    AND scope_project IS NOT DISTINCT FROM nullif(btrim(coalesce(p_project, '')), '')
    AND scope_user IS NOT DISTINCT FROM p_user
    AND scope_device IS NOT DISTINCT FROM nullif(btrim(coalesce(p_device, '')), '');
  INSERT INTO public.settings_scoped (key, scope, scope_project, scope_user, scope_device, value, updated_by)
  VALUES (key_, p_scope, nullif(btrim(coalesce(p_project, '')), ''), p_user, nullif(btrim(coalesce(p_device, '')), ''), p_value, public.app_actor())
  ON CONFLICT DO NOTHING;
  -- The insert above is a no-op when the row already exists (any scope's partial unique index); the update then replaces the value.
  UPDATE public.settings_scoped SET value = p_value, updated_by = public.app_actor(), updated_at = now()
  WHERE key = key_ AND scope = p_scope
    AND scope_project IS NOT DISTINCT FROM nullif(btrim(coalesce(p_project, '')), '')
    AND scope_user IS NOT DISTINCT FROM p_user
    AND scope_device IS NOT DISTINCT FROM nullif(btrim(coalesce(p_device, '')), '');
  after := jsonb_build_object('key', key_, 'scope', p_scope, 'value', p_value);
  PERFORM public.log_audit_write('scoped_setting_update', 'setting', key_ || ':' || p_scope, before, after, btrim(p_reason));
  RETURN after;
END
$$;

-- Guarded write: delete one scoped value (admin.settings edit, reason, audited `scoped_setting_delete`). Missing rows are a
-- no-op that reports deleted false and writes no audit row.
CREATE OR REPLACE FUNCTION admin_delete_scoped_setting(p_key text, p_scope text, p_project text, p_user uuid, p_device text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE key_ text := btrim(coalesce(p_key, '')); before jsonb; deleted_ boolean := false;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_scope = 'global' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/scope', 'invalid', 'the global layer is owned by the existing per-setting doors, not by this one.')));
  END IF;
  IF p_scope NOT IN ('system', 'project', 'user', 'device') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/scope', 'invalid', 'scope is system, project, user or device.')));
  END IF;
  DELETE FROM public.settings_scoped
  WHERE key = key_ AND scope = p_scope
    AND scope_project IS NOT DISTINCT FROM nullif(btrim(coalesce(p_project, '')), '')
    AND scope_user IS NOT DISTINCT FROM p_user
    AND scope_device IS NOT DISTINCT FROM nullif(btrim(coalesce(p_device, '')), '')
  RETURNING jsonb_build_object('value', value) INTO before;
  deleted_ := FOUND;
  IF deleted_ THEN
    PERFORM public.log_audit_write('scoped_setting_delete', 'setting', key_ || ':' || p_scope, before, NULL, btrim(p_reason));
  END IF;
  RETURN jsonb_build_object('key', key_, 'scope', p_scope, 'deleted', deleted_);
END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['settings_resolve(text,text,uuid,text)', 'settings_scoped_list(text,text,uuid,text)', 'admin_save_scoped_setting(text,text,text,uuid,text,jsonb,text)', 'admin_delete_scoped_setting(text,text,text,uuid,text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['settings_resolve(text,text,uuid,text)', 'settings_scoped_list(text,text,uuid,text)', 'admin_save_scoped_setting(text,text,text,uuid,text,jsonb,text)', 'admin_delete_scoped_setting(text,text,text,uuid,text,text)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;
