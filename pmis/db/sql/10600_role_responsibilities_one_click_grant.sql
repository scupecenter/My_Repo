-- 10600_role_responsibilities_one_click_grant (contract 0.15.10600): roles and responsibilities inside execution (DAY1-18, K-4).
-- Mirror: db/sql/10600_role_responsibilities_one_click_grant.sql (kept byte-identical).
--
-- What this closes (proposal v2, K-4): 11 of the 13 pieces of DAY1-18 were already on main. The two remaining pieces are
-- N-045 one-click grant and N-052 on open #759. N-052 is carried by #759 itself (SettingMark, open, head 6cd6880c) and is NOT
-- duplicated here. N-124 (users and roles) is carried by open #1912 (one Online now page) — checked, no overlap with this work.
-- So this migration builds the one-click grant, the last open piece of DAY1-18:
--   1. Setting access_request.one_click_grant (enabled, notify_requester), seeded OFF: a one-click grant is a security act, so
--      nothing grants until a System Admin turns it on. Reader one_click_grant_json(); audited setter admin_set_one_click_grant
--      (System Admin only, reason, If-Match version, step-up in the service).
--   2. access_request_grant(request, profile, reason): ONE server step where the old path needed a manual profile edit after
--      the decision. It checks the switch, the open request, a named module, and an active profile; it merges View on the
--      request's module into the profile's current grants (never replacing them — idm_profile_set_grants replaces the whole
--      set, so the merge is built here) through the existing idm_profile_set_grants, which keeps its guards (reason, global
--      scope, no self-edit, resulting profile within the actor's own rights) and its audit row; then it marks the request
--      granted, tells the requester, and audits the decision as access_request_decided with granted_via 'one_click'.
--      The requester never grants their own request; a decided request cannot be granted again.
-- The responsibilities view itself needs no table: GET /roles/{id}/responsibilities reads the role's default profile and
-- enriches its grants with the permission catalogue (module names and screens) in the service, so every responsibility is
-- shown with its record/screen and its owning role. No permission, role, grant or default changes. Additive, SAFE TO REPEAT.

INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('access_request.one_click_grant',
        '{"enabled": false, "notify_requester": true, "version": 0}'::jsonb,
        'One-click access grant (migration 10600, N-045). Off by default; a System Admin turns it on. When on, POST /access-requests/{id}/grant adds View on the request''s module to the chosen profile in one step.',
        now())
ON CONFLICT (key) DO NOTHING;

-- The one-click grant setting, with its version (the 0873 texts shape).
CREATE OR REPLACE FUNCTION one_click_grant_json() RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $$
  SELECT jsonb_build_object('enabled', coalesce((s.value ->> 'enabled')::boolean, false),
           'notify_requester', coalesce((s.value ->> 'notify_requester')::boolean, true),
           'version', coalesce((s.value ->> 'version')::int, 0), 'updated_at', s.updated_at, 'updated_by', s.updated_by)
  FROM (SELECT 1) d LEFT JOIN public.settings s ON s.key = 'access_request.one_click_grant'
$$;

CREATE OR REPLACE FUNCTION admin_set_one_click_grant(p_enabled boolean, p_notify boolean, p_reason text, p_version integer) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $$
DECLARE cur jsonb; v int; nv jsonb;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'one-click grant: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  PERFORM 1 FROM public.settings WHERE key = 'access_request.one_click_grant' FOR UPDATE;
  SELECT value INTO cur FROM public.settings WHERE key = 'access_request.one_click_grant';
  v := coalesce((cur ->> 'version')::int, 0);
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  nv := jsonb_build_object('version', v + 1, 'enabled', p_enabled, 'notify_requester', p_notify);
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('access_request.one_click_grant', nv, 'One-click access grant (migration 10600, N-045). Off by default; a System Admin turns it on.', public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  PERFORM public.log_audit_write('one_click_grant_update', 'setting', 'access_request.one_click_grant', cur, nv, btrim(p_reason));
  RETURN public.one_click_grant_json();
END $$;

-- One-click grant (N-045): grant View on the request's module to a profile and mark the request granted, in one step.
-- The grant goes through idm_profile_set_grants with the profile's current grants plus the new View, so nothing else is lost.
CREATE OR REPLACE FUNCTION access_request_grant(p_id uuid, p_profile uuid, p_reason text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); r public.access_requests%ROWTYPE; why text := nullif(btrim(coalesce(p_reason, '')), '');
        cfg jsonb; merged jsonb; prof public.permission_profiles%ROWTYPE; notify_req boolean;
BEGIN
  IF a IS NULL OR NOT public.app_can('permission_profiles', 'edit') THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT value INTO cfg FROM public.settings WHERE key = 'access_request.one_click_grant';
  IF NOT coalesce((cfg ->> 'enabled')::boolean, false) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/enabled', 'code', 'disabled', 'message', 'One-click grant is off. A System Admin turns it on in Settings first.'))));
  END IF;
  notify_req := coalesce((cfg ->> 'notify_requester')::boolean, true);
  IF why IS NULL OR char_length(why) NOT BETWEEN 3 AND 1000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/reason', 'code', 'invalid', 'message', 'A reason of 3 to 1000 characters.'))));
  END IF;
  SELECT * INTO r FROM public.access_requests WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The request does not exist.')); END IF;
  IF r.status <> 'open' THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The request was already decided.')); END IF;
  IF r.user_id = a THEN RAISE EXCEPTION 'nobody grants their own request' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF r.module_key IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/module_key', 'code', 'missing', 'message', 'This request names no module, so there is nothing to grant. Decide it from the profile editor instead.'))));
  END IF;
  -- Serialize against every other grant-set replacement of this profile (Strix 2026-12-18):
  -- the profile row lock is held from before the current grants are read until commit, and
  -- idm_profile_set_grants below takes the same lock, so a concurrent edit can neither be
  -- overwritten by this merge nor resurrect a grant it removed.
  SELECT * INTO prof FROM public.permission_profiles WHERE id = p_profile FOR UPDATE;
  IF NOT FOUND OR NOT prof.is_active THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/profile_id', 'code', 'not_found', 'message', 'No such active profile.'))));
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('module', g.module_key, 'action', g.action::text)), '[]'::jsonb)
    INTO merged FROM public.permission_grants g WHERE g.profile_id = p_profile;
  IF NOT EXISTS (SELECT 1 FROM public.permission_grants WHERE profile_id = p_profile AND module_key = r.module_key AND action = 'view') THEN
    merged := merged || jsonb_build_array(jsonb_build_object('module', r.module_key, 'action', 'view'));
  END IF;
  PERFORM public.idm_profile_set_grants(p_profile, merged, why);
  UPDATE public.access_requests SET status = 'granted', decided_by = a, decided_at = now(), decision_reason = why, profile_id = p_profile WHERE id = p_id;
  IF notify_req THEN
    INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
    VALUES (r.user_id, 'in_app', 'system',
      left(public.access_request_text('granted', 'Access granted'), 200),
      left(r.area || E'\n' || why, 2000), CASE WHEN r.area ~ '^/[A-Za-z0-9/_?=&.%+\-]*$' AND r.area NOT LIKE '//%' THEN r.area ELSE NULL END);
  END IF;
  INSERT INTO public.audit_log (action, entity_type, entity_id, after, actor_id, reason)
  VALUES ('access_request_decided', 'user', r.user_id::text,
    jsonb_build_object('request_id', p_id, 'status', 'granted', 'granted_via', 'one_click', 'area', r.area, 'module_key', r.module_key, 'profile_id', p_profile), a, why);
END $$;

DO $$
BEGIN
  ALTER FUNCTION one_click_grant_json() OWNER TO pmis_definer;
  ALTER FUNCTION admin_set_one_click_grant(boolean, boolean, text, integer) OWNER TO pmis_definer;
  ALTER FUNCTION access_request_grant(uuid, uuid, text) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION one_click_grant_json(), admin_set_one_click_grant(boolean, boolean, text, integer), access_request_grant(uuid, uuid, text) FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION one_click_grant_json(), admin_set_one_click_grant(boolean, boolean, text, integer), access_request_grant(uuid, uuid, text) TO pmis_app;
  END IF;
  -- access_request_grant runs as pmis_definer and merges grants through
  -- idm_profile_set_grants (owner pmis_identity_owner, EXECUTE for pmis_app only):
  -- without this grant the nested call is permission denied (403).
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    GRANT EXECUTE ON FUNCTION idm_profile_set_grants(uuid, jsonb, text) TO pmis_definer;
  END IF;
END $$;

-- No new table, so data_reset_plan needs no patch (access_requests stays KEEP from 0873).

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('one_click_grant_applied', 'setting', 'access_request.one_click_grant',
        jsonb_build_object('enabled', false, 'notify_requester', true),
        'Migration 10600: one-click access grant (N-045, DAY1-18/K-4) seeded off; the grant door and the setting door are live.');

-- The key is declared in the central settings registry (9639), so completeness stays empty.
-- Guarded: on a fresh install this migration runs before the registry (9639) in lexical
-- order, so 9974_one_click_grant_registry_guard declares the key there; on an existing
-- install the insert below runs.
DO $$
BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    EXECUTE $reg$
SELECT set_config('app.region_ids', '*', true);
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('access_request.one_click_grant', 'access_request', 'object', '{"enabled": false, "notify_requester": true, "version": 0}'::jsonb,
   'admin_set_one_click_grant', '/admin/profiles',
   'One-click access grant (migration 10600, N-045): off by default; when on, POST /access-requests/{id}/grant adds View on the request module to the chosen profile in one step. System Admin only, reason, step-up and If-Match, audited one_click_grant_update.',
   'positions catalogue (10600): key seeded by 10600, declared with its complete seed default', now(), ARRAY['global'],
   '{"required_keys":["enabled","notify_requester"]}'::jsonb,
   '{"control":"json","section":"access-requests","label_en":"One-click access grant","label_ar":"منح الوصول بنقرة واحدة","order":100}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"api","route":"/access-requests/:id/grant","en":"One-click grant","ar":"المنح بنقرة واحدة"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;
$reg$;
  END IF;
END $$;

-- Grant-set replacement serialized on the profile row (Strix 2026-12-18). Same body and
-- guards as 008_identity_writes, plus the row lock first: access_request_grant reads the
-- current grants and merges into them, so both paths must hold the same lock or a
-- concurrent replacement is lost / a removed grant returns. CREATE OR REPLACE keeps the
-- existing owner (pmis_identity_owner) and grants.
CREATE OR REPLACE FUNCTION idm_profile_set_grants(p_profile uuid, p_grants jsonb, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.idm_actor('permission_profiles', 'edit'); g jsonb;
BEGIN
  PERFORM public.idm_need_reason(p_reason);
  PERFORM public.idm_need_global('permission_profiles', 'edit');
  PERFORM 1 FROM public.permission_profiles WHERE id = p_profile FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'profile not found'; END IF;
  IF public.idm_actor_uses_profile(p_profile) THEN RAISE EXCEPTION 'you cannot edit a profile that gives you rights' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.app_actor_is_system_admin() THEN
    FOR g IN SELECT * FROM jsonb_array_elements(coalesce(p_grants, '[]'::jsonb)) LOOP
      IF NOT public.app_has_permission(a, g->>'module', (g->>'action')::"PermissionAction") THEN
        RAISE EXCEPTION 'cannot grant %.% : you do not hold it', g->>'module', g->>'action' USING ERRCODE = 'insufficient_privilege';
      END IF;
    END LOOP;
  END IF;
  DELETE FROM public.permission_grants WHERE profile_id = p_profile;
  FOR g IN SELECT * FROM jsonb_array_elements(coalesce(p_grants, '[]'::jsonb)) LOOP
    INSERT INTO public.permission_grants VALUES (p_profile, g->>'module', (g->>'action')::"PermissionAction") ON CONFLICT DO NOTHING;
  END LOOP;
  UPDATE public.permission_profiles SET reason = p_reason, changed_by = a WHERE id = p_profile;
  IF NOT public.idm_profile_within_actor(p_profile) THEN RAISE EXCEPTION 'resulting profile is wider than your own rights' USING ERRCODE = 'insufficient_privilege'; END IF; -- post-state
  PERFORM public.idm_audit('profile_grants_set', 'permission_profile', p_profile::text, NULL, p_grants, p_reason);
END $$;

-- Nested-call EXECUTE re-asserted AFTER the redefinition above (CI 2026-12-18:
-- one-click grant returned 403 action_forbidden). access_request_grant runs as
-- its owner (pmis_definer, swept to sham_definer by 9403/app_grants) and calls
-- idm_profile_set_grants, whose EXECUTE is not public: grant it to both owner
-- role names, whichever exist, and re-assert owner + no PUBLIC execute here so
-- nothing depends on grants made before the CREATE OR REPLACE above.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_identity_owner') THEN
    ALTER FUNCTION idm_profile_set_grants(uuid, jsonb, text) OWNER TO pmis_identity_owner;
  END IF;
  REVOKE ALL ON FUNCTION idm_profile_set_grants(uuid, jsonb, text) FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    GRANT EXECUTE ON FUNCTION idm_profile_set_grants(uuid, jsonb, text) TO pmis_definer;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    GRANT EXECUTE ON FUNCTION idm_profile_set_grants(uuid, jsonb, text) TO sham_definer;
  END IF;
  -- access_request_grant runs as its owner (pmis_definer, renamed/swept to
  -- sham_definer) and locks the profile row FOR UPDATE before reading its
  -- grants; row locking needs UPDATE privilege and the definer held SELECT
  -- only on permission_profiles, so the grant door died with permission
  -- denied (403 action_forbidden, CI 2026-12-18). UPDATE (id) is the
  -- narrowest privilege that allows the lock. Both role names, whichever
  -- exist: on a fresh install this runs before 8853 creates sham_definer,
  -- so the pmis_definer grant follows the rename; on an existing install
  -- both names exist and the working role is sham_definer.
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    GRANT UPDATE (id) ON public.permission_profiles TO pmis_definer;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    GRANT UPDATE (id) ON public.permission_profiles TO sham_definer;
  END IF;
END $$;
