-- 0893: security settings pages hidden from view-only roles (N-050, part of the security section).
--
-- WHY. The pages of Settings > Security (staff visibility, retention, DLP, limits, support access, new-device codes, the passkey
-- policy) today open for anyone who may view admin.settings (a view grant, e.g. the Project Manager profile of 0013). These pages
-- hold the security posture of the whole system, so a role that only views should not see them unless an admin says so.
--
-- WHAT THIS ADDS.
--   1. The setting security.settings_roles = {"allowed_role_ids": []}, guarded by settings_guarded_keys (0072) like 0290: it changes
--      only through admin_set_security_settings_roles. Empty by default: no role is excepted, so the pages are hidden from every
--      view-only role until an admin allows one.
--   2. security_settings_roles_cfg(): the sanitised setting (anything that is not a uuid list reads as [] = nobody excepted).
--   3. app_may_view_security_settings(): the check the API applies before every page of Settings > Security. True for a System
--      Admin and for a delegate holding settings edit (they manage these pages), else true only when the actor holds an active
--      assignment of an allowed role. Everyone else is refused with module_forbidden: same pages in the UI and the API.
--   4. security_pages_access(): the small read door for any signed-in user (may_view only); the web hides the Security tab on it.
--   5. security_settings_roles_state(): the read door of the configuration screen (every role with its allowed flag).
--   6. admin_set_security_settings_roles(p_allowed, p_reason, p_version): the write door. System Admin only (the allowlist changes
--      what every holder of a role can see), a reason of 3+ characters, the version (If-Match, precondition_failed), one audit row
--      security_settings_roles_update with before and after. The step-up is enforced by the API (PUT /settings/security-role-access).
--
-- security.locks (0290) is untouched: every signed-in user still reads the two lock booleans, the share and export UI of every
-- screen needs them. No table is added, so the data reset plan does not change. No existing permission logic is altered: the new
-- check runs only in front of the security settings pages.
--
-- Function rules: SECURITY DEFINER, search_path = pg_catalog, public, pg_temp, EXECUTE revoked from PUBLIC, owned by pmis_definer.
SELECT set_config('app.region_ids', '*', true);

GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('security.settings_roles', '{"allowed_role_ids": []}'::jsonb,
        'N-050 (0893): roles whose holders may open the security settings pages although they only view. Changed only through admin_set_security_settings_roles.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_security_settings_roles ON settings;
DROP TRIGGER IF EXISTS b_settings_security_settings_roles_update ON settings;
DROP TRIGGER IF EXISTS b_settings_security_settings_roles_delete ON settings;
CREATE TRIGGER b_settings_security_settings_roles BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'security.settings_roles') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_security_settings_roles_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'security.settings_roles' OR NEW.key = 'security.settings_roles') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_security_settings_roles_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'security.settings_roles') EXECUTE FUNCTION settings_guarded_keys();

-- The setting as stored, sanitised: only valid uuid strings survive, anything else reads as [].
CREATE OR REPLACE FUNCTION security_settings_roles_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; ids uuid[];
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'security.settings_roles';
  IF v IS NULL OR jsonb_typeof(v -> 'allowed_role_ids') <> 'array' THEN ids := '{}'::uuid[];
  ELSE
    SELECT coalesce(array_agg(x::uuid), '{}'::uuid[]) INTO ids
      FROM (SELECT DISTINCT e #>> '{}' AS x FROM jsonb_array_elements(v -> 'allowed_role_ids') e) s
     WHERE x ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  END IF;
  RETURN jsonb_build_object('allowed_role_ids', coalesce(to_jsonb(ids), '[]'::jsonb));
END $$;

-- The one check the API applies in front of every security settings page.
CREATE OR REPLACE FUNCTION app_may_view_security_settings() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); allowed uuid[];
BEGIN
  IF actor IS NULL THEN RETURN false; END IF;
  IF coalesce(public.app_actor_is_system_admin(), false) THEN RETURN true; END IF;
  IF coalesce(public.app_actor_is_admin('settings', 'edit'), false) THEN RETURN true; END IF;
  SELECT coalesce(array_agg(e::uuid), '{}'::uuid[]) INTO allowed
    FROM jsonb_array_elements_text(public.security_settings_roles_cfg() -> 'allowed_role_ids') e;
  IF coalesce(array_length(allowed, 1), 0) = 0 THEN RETURN false; END IF;
  RETURN EXISTS (
    SELECT 1 FROM public.user_role_assignments a
     WHERE a.user_id = actor AND a.role_id = ANY (allowed)
       AND a.valid_from <= clock_timestamp() AND (a.valid_to IS NULL OR a.valid_to > clock_timestamp()));
END $$;

-- The small read door for any signed-in user: may_view only, no role list, no setting content.
CREATE OR REPLACE FUNCTION security_pages_access() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object('may_view', public.app_may_view_security_settings());
END $$;

-- The configuration screen: every active role with its allowed flag, plus the usual version and can_edit.
CREATE OR REPLACE FUNCTION security_settings_roles_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; allowed uuid[];
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (coalesce(public.app_actor_is_system_admin(), false) OR coalesce(public.app_actor_is_admin('settings', 'edit'), false)) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin or a settings editor reads the security page roles.'));
  END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'security.settings_roles';
  SELECT coalesce(array_agg(e::uuid), '{}'::uuid[]) INTO allowed
    FROM jsonb_array_elements_text(public.security_settings_roles_cfg() -> 'allowed_role_ids') e;
  RETURN jsonb_build_object(
    'roles', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', r.id, 'code', r.code, 'name_en', r.name_en, 'name_ar', r.name_ar,
                                          'allowed', r.id = ANY (allowed)) ORDER BY r.sort, r.code)
        FROM public.roles r WHERE r.is_active), '[]'::jsonb),
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('security.settings_roles'),
    'can_edit', coalesce(public.app_actor_is_system_admin(), false));
END $$;

CREATE OR REPLACE FUNCTION admin_set_security_settings_roles(p_allowed uuid[], p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; bad uuid; before_cfg jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin changes the security page roles.'));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_allowed IS NULL THEN p_allowed := '{}'::uuid[]; END IF;
  SELECT r INTO bad FROM unnest(p_allowed) AS r WHERE NOT EXISTS (SELECT 1 FROM public.roles WHERE id = r AND is_active) LIMIT 1;
  IF bad IS NOT NULL THEN PERFORM public.wfe_err1('/allowed_role_ids', 'unknown', 'Every id must be an active role.'); END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('security.settings_roles', '{"allowed_role_ids": []}'::jsonb,
          'N-050 (0893): roles whose holders may open the security settings pages although they only view. Changed only through admin_set_security_settings_roles.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'security.settings_roles' FOR UPDATE;
  cur := public.security_settings_roles_state();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF (SELECT coalesce(array_agg(x::uuid ORDER BY x::uuid), '{}'::uuid[]) FROM jsonb_array_elements_text(public.security_settings_roles_cfg() -> 'allowed_role_ids') AS x)
       = (SELECT coalesce(array_agg(x ORDER BY x), '{}'::uuid[]) FROM (SELECT DISTINCT unnest(p_allowed) AS x) d) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the security page roles in force.'));
  END IF;
  before_cfg := public.security_settings_roles_cfg();
  UPDATE public.settings
     SET value = jsonb_build_object('allowed_role_ids', coalesce((SELECT jsonb_agg(x ORDER BY x::text) FROM (SELECT DISTINCT unnest(p_allowed) AS x) d), '[]'::jsonb)),
         updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'security.settings_roles';
  res := public.security_settings_roles_state();
  PERFORM public.log_audit_write('security_settings_roles_update', 'setting', 'security.settings_roles',
    before_cfg, public.security_settings_roles_cfg(), btrim(p_reason));
  RETURN res;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['security_settings_roles_cfg()', 'app_may_view_security_settings()', 'security_pages_access()', 'security_settings_roles_state()', 'admin_set_security_settings_roles(uuid[],text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION app_may_view_security_settings(), security_pages_access(), security_settings_roles_state(), admin_set_security_settings_roles(uuid[], text, integer) TO pmis_app;
    REVOKE ALL ON FUNCTION security_settings_roles_cfg() FROM pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('security_settings_roles_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'security.settings_roles', 'allowed_role_ids', '[]'::jsonb,
          'read', 'security_settings_roles_state', 'write', 'admin_set_security_settings_roles', 'check', 'app_may_view_security_settings', 'audit', jsonb_build_array('security_settings_roles_update')),
        'N-050 (0893): security settings pages hidden from view-only roles; per-role allowlist, empty by default.');
