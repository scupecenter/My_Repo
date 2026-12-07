-- 0899: access transparency, the read-only part of N-092 (part of the security section). View-as is a separate later change
-- with its own switch; this migration only explains and records.
--
-- WHY. An administrator should answer three questions without guessing: why can this person see this (why-can-see), who can
-- use this part of the workspace (access review), and who looked at a sensitive record (who-viewed log). All three read what
-- already exists: the permission resolvers of 0004 and the audit log of 0001/0002.
--
-- WHAT THIS ADDS. No new table; the who-viewed rows live in audit_log with action 'record_view'.
--   1. A guarded setting security.view_log = {"entity_types": []}: which sensitive reads are recorded. Allowed values are
--      'staff' (staff registry person), 'site' (site record) and 'audit' (the audit log page). Empty by default: nothing is
--      recorded until a System Admin turns types on, with a reason and the step-up (PUT /settings/view-log-settings).
--   2. access_explain(p_user, p_module, p_action): why a user holds (module, action): System Admin membership, each active
--      assignment whose profile grants match (role, profiles, grants, regions), each effective delegation that covers it
--      (grantor, grant, regions, full). A user asks about themself; asking about someone else needs System Admin.
--   3. access_review(p_module): every active user with at least one action in the module, with the actions and the
--      System Admin flag. System Admin only.
--   4. log_record_view(p_entity_type, p_entity_id, p_site_id, p_region_id): the API calls it when a sensitive read is
--      served; it writes one audit_log row only when the type is configured on, attributed to the signed-in actor. An
--      unconfigured type is a no-op, so the app role cannot write view rows at will.
--   5. security_view_log(p_entity_type, p_limit): the recent record_view rows with the actor. System Admin only.
-- No permission logic changes: the resolvers are read, not replaced. Additive.
SELECT set_config('app.region_ids', '*', true);

GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;
GRANT SELECT ON permission_profiles, user_role_assignment_profiles, delegation_grants, delegation_regions TO pmis_definer;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('security.view_log', '{"entity_types": []}'::jsonb,
        'N-092 (0899): which sensitive reads are recorded in the who-viewed log (staff, site, audit). Changed only through admin_set_view_log.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_view_log ON settings;
DROP TRIGGER IF EXISTS b_settings_view_log_update ON settings;
DROP TRIGGER IF EXISTS b_settings_view_log_delete ON settings;
CREATE TRIGGER b_settings_view_log BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'security.view_log') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_view_log_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'security.view_log' OR NEW.key = 'security.view_log') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_view_log_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'security.view_log') EXECUTE FUNCTION settings_guarded_keys();

CREATE OR REPLACE FUNCTION view_log_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; types text[];
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'security.view_log';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN v := '{}'::jsonb; END IF;
  SELECT coalesce(array_agg(DISTINCT e), ARRAY[]::text[]) INTO types
  FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(v -> 'entity_types') = 'array' THEN v -> 'entity_types' ELSE '[]'::jsonb END) e
  WHERE e = ANY (ARRAY['staff', 'site', 'audit']);
  RETURN jsonb_build_object('entity_types', types);
END $$;

CREATE OR REPLACE FUNCTION view_log_settings_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin reads the who-viewed log setting.'));
  END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'security.view_log';
  RETURN jsonb_build_object(
    'entity_types', public.view_log_cfg() -> 'entity_types',
    'allowed_types', jsonb_build_array('staff', 'site', 'audit'),
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('security.view_log'),
    'can_edit', true);
END $$;

CREATE OR REPLACE FUNCTION admin_set_view_log(p_entity_types text[], p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; before_cfg jsonb; types text[];
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin changes the who-viewed log.'));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_entity_types IS NULL THEN p_entity_types := ARRAY[]::text[]; END IF;
  IF EXISTS (SELECT 1 FROM unnest(p_entity_types) e WHERE NOT (e = ANY (ARRAY['staff', 'site', 'audit']))) THEN
    PERFORM public.wfe_err1('/entity_types', 'invalid', 'Allowed values: staff, site, audit.');
  END IF;
  SELECT coalesce(array_agg(DISTINCT e ORDER BY e), ARRAY[]::text[]) INTO types FROM unnest(p_entity_types) e;
  INSERT INTO settings (key, value, description, updated_at)
  VALUES ('security.view_log', '{"entity_types": []}'::jsonb,
          'N-092 (0899): which sensitive reads are recorded in the who-viewed log (staff, site, audit). Changed only through admin_set_view_log.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'security.view_log' FOR UPDATE;
  cur := public.view_log_settings_state();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before_cfg := public.view_log_cfg();
  IF before_cfg = jsonb_build_object('entity_types', types) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This is already the who-viewed log setting in force.'));
  END IF;
  UPDATE public.settings
     SET value = jsonb_build_object('entity_types', types), updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'security.view_log';
  res := public.view_log_settings_state();
  PERFORM public.log_audit_write('security_view_log_update', 'setting', 'security.view_log',
    before_cfg, public.view_log_cfg(), btrim(p_reason));
  RETURN res;
END $$;

CREATE OR REPLACE FUNCTION access_explain(p_user uuid, p_module text, p_action "PermissionAction") RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); sources jsonb := '[]'::jsonb; r record; regions jsonb;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF actor IS DISTINCT FROM p_user AND NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin explains someone else''s access.'));
  END IF;
  IF p_user IS NULL OR NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_user AND u.status = 'active') THEN
    PERFORM public.wfe_err1('/user_id', 'not_found', 'No active user with this id.');
  END IF;
  IF public.app_user_is_system_admin(p_user) THEN
    sources := sources || jsonb_build_array(jsonb_build_object('source', 'system_admin', 'detail', 'Member of the System Admins group'));
  END IF;
  FOR r IN
    SELECT d.id, d.is_full, d.all_regions, d.from_user_id,
           (SELECT array_agg(DISTINCT dg.module_key) FROM public.delegation_grants dg
             WHERE dg.delegation_id = d.id AND dg.action = p_action
               AND (dg.module_key = '*' OR p_module = dg.module_key OR p_module LIKE dg.module_key || '.%')) AS grants,
           (SELECT array_agg(dr.region_id) FROM public.delegation_regions dr WHERE dr.delegation_id = d.id) AS region_ids
    FROM public.app_user_delegations(p_user) x(id)
    JOIN public.delegations d ON d.id = x.id
    WHERE d.is_full OR public.deleg_covers(d.id, p_module, p_action)
  LOOP
    regions := CASE WHEN r.all_regions THEN to_jsonb('*'::text) ELSE coalesce(to_jsonb(r.region_ids), '[]'::jsonb) END;
    sources := sources || jsonb_build_array(jsonb_build_object(
      'source', 'delegation', 'grantor', public.wfe_user_ref(r.from_user_id), 'full', r.is_full,
      'grants', coalesce(to_jsonb(r.grants), '[]'::jsonb), 'regions', regions));
  END LOOP;
  FOR r IN
    SELECT a.id, ro.code AS role_code, ro.name_en AS role_name, a.all_regions,
           (SELECT array_agg(ar.region_id) FROM public.user_role_assignment_regions ar WHERE ar.assignment_id = a.id) AS region_ids,
           (SELECT jsonb_agg(DISTINCT pp.name) FROM public.user_role_assignment_profiles ap
              JOIN public.permission_profiles pp ON pp.id = ap.profile_id AND pp.is_active
              JOIN public.permission_grants g ON g.profile_id = pp.id AND g.action = p_action
                AND (g.module_key = '*' OR p_module = g.module_key OR p_module LIKE g.module_key || '.%')
             WHERE ap.assignment_id = a.id
               AND (a.all_modules OR EXISTS (SELECT 1 FROM public.user_role_assignment_modules m
                      WHERE m.assignment_id = a.id AND m.module_key = split_part(g.module_key, '.', 1)))) AS profiles,
           (SELECT array_agg(DISTINCT g.module_key) FROM public.user_role_assignment_profiles ap
              JOIN public.permission_profiles pp ON pp.id = ap.profile_id AND pp.is_active
              JOIN public.permission_grants g ON g.profile_id = pp.id AND g.action = p_action
                AND (g.module_key = '*' OR p_module = g.module_key OR p_module LIKE g.module_key || '.%')
             WHERE ap.assignment_id = a.id
               AND (a.all_modules OR EXISTS (SELECT 1 FROM public.user_role_assignment_modules m
                      WHERE m.assignment_id = a.id AND m.module_key = split_part(g.module_key, '.', 1)))) AS grants
    FROM public.user_role_assignments a
    JOIN public.users u ON u.id = a.user_id AND u.status = 'active'
    JOIN public.roles ro ON ro.id = a.role_id
    WHERE a.user_id = p_user AND a.valid_from <= now() AND (a.valid_to IS NULL OR a.valid_to > now())
  LOOP
    IF r.grants IS NULL THEN CONTINUE; END IF;
    regions := CASE WHEN r.all_regions THEN to_jsonb('*'::text) ELSE coalesce(to_jsonb(r.region_ids), '[]'::jsonb) END;
    sources := sources || jsonb_build_array(jsonb_build_object(
      'source', 'assignment', 'role', r.role_code, 'role_name', r.role_name,
      'profiles', coalesce(r.profiles, '[]'::jsonb), 'grants', to_jsonb(r.grants), 'regions', regions));
  END LOOP;
  RETURN jsonb_build_object(
    'user', public.wfe_user_ref(p_user), 'module', p_module, 'action', p_action::text,
    'allowed', public.app_has_permission(p_user, p_module, p_action), 'sources', sources);
END $$;

CREATE OR REPLACE FUNCTION access_review(p_module text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rows jsonb;
BEGIN
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin reviews access.'));
  END IF;
  WITH users_with AS (
    SELECT u.id, u.display_name, public.app_user_is_system_admin(u.id) AS sys,
           (SELECT array_agg(DISTINCT r.action::text ORDER BY r.action::text)
              FROM public.app_resolve_permissions(u.id) r
             WHERE r.module_key = '*' OR p_module = r.module_key OR p_module LIKE r.module_key || '.%') AS actions
    FROM public.users u
    WHERE u.status = 'active'
    ORDER BY u.display_name
    LIMIT 500
  )
  SELECT jsonb_agg(jsonb_build_object('user', public.wfe_user_ref(w.id), 'system_admin', w.sys, 'actions', coalesce(to_jsonb(w.actions), '[]'::jsonb)))
  INTO rows FROM users_with w WHERE w.sys OR w.actions IS NOT NULL;
  RETURN jsonb_build_object('module', p_module, 'users', coalesce(rows, '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION log_record_view(p_entity_type text, p_entity_id text, p_site_id uuid DEFAULT NULL, p_region_id integer DEFAULT NULL) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor();
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (public.view_log_cfg() -> 'entity_types' ? left(coalesce(p_entity_type, ''), 40)) THEN RETURN; END IF;
  INSERT INTO public.audit_log (action, entity_type, entity_id, site_id, region_id, actor_id)
  VALUES ('record_view', left(p_entity_type, 40), left(coalesce(p_entity_id, ''), 200), p_site_id, p_region_id, actor);
END $$;

CREATE OR REPLACE FUNCTION security_view_log(p_entity_type text DEFAULT NULL, p_limit integer DEFAULT 100) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rows jsonb;
BEGIN
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin reads the who-viewed log.'));
  END IF;
  SELECT jsonb_agg(x.row) INTO rows FROM (
    SELECT jsonb_build_object('at', a.at, 'actor', public.wfe_user_ref(a.actor_id), 'entity_type', a.entity_type,
                              'entity_id', a.entity_id, 'site_id', a.site_id, 'region_id', a.region_id) AS row
    FROM public.audit_log a
    WHERE a.action = 'record_view' AND (p_entity_type IS NULL OR a.entity_type = p_entity_type)
    ORDER BY a.at DESC
    LIMIT least(greatest(coalesce(p_limit, 100), 1), 500)
  ) x;
  RETURN jsonb_build_object('rows', coalesce(rows, '[]'::jsonb), 'entity_types', public.view_log_cfg() -> 'entity_types');
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'view_log_cfg()', 'view_log_settings_state()', 'admin_set_view_log(text[],text,integer)',
    'access_explain(uuid,text,"PermissionAction")', 'access_review(text)',
    'log_record_view(text,text,uuid,integer)', 'security_view_log(text,integer)'
  ] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION view_log_settings_state(), admin_set_view_log(text[], text, integer),
      access_explain(uuid, text, "PermissionAction"), access_review(text),
      log_record_view(text, text, uuid, integer), security_view_log(text, integer) TO pmis_app;
    REVOKE ALL ON FUNCTION view_log_cfg() FROM pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('access_transparency_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'security.view_log', 'entity_types', '[]'::jsonb,
          'read', jsonb_build_array('access_explain', 'access_review', 'security_view_log', 'view_log_settings_state'),
          'write', 'admin_set_view_log', 'log', 'log_record_view',
          'audit', jsonb_build_array('security_view_log_update', 'record_view')),
        'N-092 (0899): access transparency, read-only part: why-can-see, access review and the who-viewed log; nothing logged until configured.');
