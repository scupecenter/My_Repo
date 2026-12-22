-- 12622_identity_rls_real (ARCH46-22): identity/delegation RLS becomes real.
--
-- WHY. 12315 enabled+forced RLS on the ten identity tables but its SELECT
-- policy was USING (true): nominal for reading. Any app-role session — signed
-- in or not, an injection or a bug — read every user (email, phone), every
-- assignment and every delegation, and the eleventh child
-- user_role_assignment_projects (12312) had no RLS at all.
--
-- WHAT. Fail-closed, party-scoped read policies on all eleven tables, writes
-- unchanged (seeding only, behind the grants and idm_* doors):
--   * no verified actor and no signed job  -> no rows, on every table
--     (app_actor() is active-only, so a pending_assignment account, whose
--     signed context names it but who is not an actor yet, still reads its
--     own user row and its own party rows through app_ctx_user(), never the
--     directory: GET /me must work for a pending account);
--   * users: live directory for a verified actor; deleted, purged and
--     break-glass accounts only for themselves or an identity admin;
--   * groups: active groups for a verified actor, inactive admin-only;
--   * group_members: current members of ordinary groups; the System Admins
--     roster and ended memberships only for self, fellow members, admins;
--   * delegations + grants + regions: parties only (delegator, target user,
--     target-group member, target-role holder) or an identity admin;
--   * assignments + children (modules, profiles, regions, projects): current
--     assignments readable by a verified actor (pickers, counts, matrix);
--     future/expired assignments only for the holder, the assigner, admins.
-- A signed job (via=job, job name in the MAC-verified context) and the
-- seeding/migration role keep working; SECURITY DEFINER doors owned by the
-- BYPASSRLS identity/definer owners are unaffected. "Identity admin" is a
-- System Admin or an effective admin.users / admin.delegation / admin.groups
-- / settings view right (assignments and delegations both count, through
-- app_has_permission). Policies name their roles, never PUBLIC (9997).
-- Each SELECT condition is installed twice: as the permissive policy and as a
-- RESTRICTIVE policy of the same name suffix. 9981 (lexicographically after
-- 12622 on a fresh install) replaces the permissive policy of
-- user_role_assignment_projects with the old 12315 USING (true); permissive
-- policies OR together but a restrictive policy ANDs, so the fail-closed
-- condition still decides on a fresh install, and on an upgrade (12622 last)
-- the pair is simply the same condition twice.
-- Mirror: db/sql/12622_identity_rls_real.sql (byte-identical prisma migration).
SELECT set_config('app.region_ids', '*', true);

-- 4731 adds group_members.ends_on, which sorts after 12622 in lexicographic
-- migration order (LC_ALL=C); ensure the column exists before the policy runs.
ALTER TABLE public.group_members ADD COLUMN IF NOT EXISTS ends_on date;

CREATE OR REPLACE FUNCTION identity_actor_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.app_actor() IS NOT NULL AND (
    public.app_actor_is_system_admin()
    OR public.app_has_permission(public.app_actor(), 'admin.users', 'view')
    OR public.app_has_permission(public.app_actor(), 'admin.delegation', 'view')
    OR public.app_has_permission(public.app_actor(), 'admin.groups', 'view')
    OR public.app_has_permission(public.app_actor(), 'settings', 'view'))
$$;

CREATE OR REPLACE FUNCTION identity_signed_job() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(public.app_ctx() ->> 'via' = 'job'
                  AND nullif(public.app_ctx_get('job_name'), '') IS NOT NULL, false)
$$;

CREATE OR REPLACE FUNCTION identity_delegation_party(p_delegation uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.app_ctx_user() IS NOT NULL AND (
    public.identity_actor_admin()
    OR EXISTS (SELECT 1 FROM public.delegations d
                WHERE d.id = p_delegation
                  AND (d.from_user_id = public.app_ctx_user()
                       OR d.target_user_id = public.app_ctx_user()
                       OR d.revoked_by = public.app_ctx_user()
                       OR (d.target_group_id IS NOT NULL AND EXISTS (
                             SELECT 1 FROM public.group_members gm
                              WHERE gm.group_id = d.target_group_id
                                AND gm.user_id = public.app_ctx_user()))
                       OR (d.target_role_id IS NOT NULL AND EXISTS (
                             SELECT 1 FROM public.user_role_assignments a
                              WHERE a.user_id = public.app_ctx_user()
                                AND a.role_id = d.target_role_id
                                AND a.valid_from <= now()
                                AND (a.valid_to IS NULL OR a.valid_to > now()))))))
$$;

CREATE OR REPLACE FUNCTION identity_assignment_visible(p_assignment uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.app_ctx_user() IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.user_role_assignments a
     WHERE a.id = p_assignment
       AND (((a.valid_from <= now() AND (a.valid_to IS NULL OR a.valid_to > now()))
             AND public.app_actor() IS NOT NULL)
            OR a.user_id = public.app_ctx_user()
            OR a.assigned_by = public.app_ctx_user()
            OR public.identity_actor_admin()))
$$;

CREATE OR REPLACE FUNCTION identity_group_member_visible(p_group uuid, p_user uuid, p_ends_on date) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.app_ctx_user() IS NOT NULL AND (
    p_user = public.app_ctx_user()
    OR public.identity_actor_admin()
    OR EXISTS (SELECT 1 FROM public.group_members me
                WHERE me.group_id = p_group AND me.user_id = public.app_ctx_user())
    OR (public.app_actor() IS NOT NULL
        AND coalesce(p_ends_on, current_date) >= current_date
        AND EXISTS (SELECT 1 FROM public.groups g
                     WHERE g.id = p_group AND NOT g.is_system_admins AND g.is_active)))
$$;

ALTER TABLE public.user_role_assignment_projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_role_assignment_projects FORCE ROW LEVEL SECURITY;

DO $$
DECLARE roles text; t text;
BEGIN
  SELECT string_agg(quote_ident(rolname), ', ' ORDER BY ord) INTO roles
    FROM unnest(ARRAY['sham_app', 'pmis_app', 'sham_migrator', 'pmis_migrator',
                      'sham_reset_owner', 'pmis_reset_owner', 'sham_definer', 'pmis_definer',
                      'sham_identity_owner', 'pmis_identity_owner']) WITH ORDINALITY AS want(rolname, ord)
   WHERE EXISTS (SELECT 1 FROM pg_roles WHERE pg_roles.rolname = want.rolname);
  IF roles IS NULL THEN RAISE EXCEPTION '12622: no application/owner role exists'; END IF;

  -- Replace the nominal 12315 SELECT policies (and add the missing child).
  FOREACH t IN ARRAY ARRAY['users', 'groups', 'group_members', 'delegations', 'delegation_grants',
                           'delegation_regions', 'user_role_assignments', 'user_role_assignment_modules',
                           'user_role_assignment_profiles', 'user_role_assignment_regions',
                           'user_role_assignment_projects'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_identity_select ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_identity_insert ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_identity_insert ON public.%I FOR INSERT TO %s WITH CHECK (public.app_is_seeding())', t, roles);
    EXECUTE format('DROP POLICY IF EXISTS rls_identity_update ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_identity_update ON public.%I FOR UPDATE TO %s USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding())', t, roles);
    EXECUTE format('DROP POLICY IF EXISTS rls_identity_delete ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_identity_delete ON public.%I FOR DELETE TO %s USING (public.app_is_seeding())', t, roles);
  END LOOP;

  EXECUTE format('DROP POLICY IF EXISTS rls_identity_select_restrictive ON public.users');
  EXECUTE format('CREATE POLICY rls_identity_select ON public.users FOR SELECT TO %s USING (
    public.app_is_seeding() OR (SELECT public.identity_signed_job())
    OR ((SELECT public.app_actor()) IS NOT NULL
        AND ((deleted_at IS NULL AND purged_at IS NULL AND NOT is_break_glass)
             OR id = (SELECT public.app_actor())
             OR (SELECT public.identity_actor_admin())))
    OR id = (SELECT public.app_ctx_user()))', roles);
  EXECUTE format('CREATE POLICY rls_identity_select_restrictive ON public.users AS RESTRICTIVE FOR SELECT TO %s USING (
    public.app_is_seeding() OR (SELECT public.identity_signed_job())
    OR ((SELECT public.app_actor()) IS NOT NULL
        AND ((deleted_at IS NULL AND purged_at IS NULL AND NOT is_break_glass)
             OR id = (SELECT public.app_actor())
             OR (SELECT public.identity_actor_admin())))
    OR id = (SELECT public.app_ctx_user()))', roles);
  EXECUTE format('DROP POLICY IF EXISTS rls_identity_select_restrictive ON public.groups');
  EXECUTE format('CREATE POLICY rls_identity_select ON public.groups FOR SELECT TO %s USING (
    public.app_is_seeding() OR (SELECT public.identity_signed_job())
    OR ((SELECT public.app_actor()) IS NOT NULL
        AND (is_active OR (SELECT public.identity_actor_admin()))))', roles);
  EXECUTE format('CREATE POLICY rls_identity_select_restrictive ON public.groups AS RESTRICTIVE FOR SELECT TO %s USING (
    public.app_is_seeding() OR (SELECT public.identity_signed_job())
    OR ((SELECT public.app_actor()) IS NOT NULL
        AND (is_active OR (SELECT public.identity_actor_admin()))))', roles);
  EXECUTE format('DROP POLICY IF EXISTS rls_identity_select_restrictive ON public.group_members');
  EXECUTE format('CREATE POLICY rls_identity_select ON public.group_members FOR SELECT TO %s USING (
    public.app_is_seeding() OR (SELECT public.identity_signed_job())
    OR public.identity_group_member_visible(group_id, user_id, ends_on))', roles);
  EXECUTE format('CREATE POLICY rls_identity_select_restrictive ON public.group_members AS RESTRICTIVE FOR SELECT TO %s USING (
    public.app_is_seeding() OR (SELECT public.identity_signed_job())
    OR public.identity_group_member_visible(group_id, user_id, ends_on))', roles);
  EXECUTE format('DROP POLICY IF EXISTS rls_identity_select_restrictive ON public.delegations');
  EXECUTE format('CREATE POLICY rls_identity_select ON public.delegations FOR SELECT TO %s USING (
    public.app_is_seeding() OR (SELECT public.identity_signed_job())
    OR public.identity_delegation_party(id))', roles);
  EXECUTE format('CREATE POLICY rls_identity_select_restrictive ON public.delegations AS RESTRICTIVE FOR SELECT TO %s USING (
    public.app_is_seeding() OR (SELECT public.identity_signed_job())
    OR public.identity_delegation_party(id))', roles);
  EXECUTE format('DROP POLICY IF EXISTS rls_identity_select_restrictive ON public.delegation_grants');
  EXECUTE format('CREATE POLICY rls_identity_select ON public.delegation_grants FOR SELECT TO %s USING (
    public.app_is_seeding() OR (SELECT public.identity_signed_job())
    OR public.identity_delegation_party(delegation_id))', roles);
  EXECUTE format('CREATE POLICY rls_identity_select_restrictive ON public.delegation_grants AS RESTRICTIVE FOR SELECT TO %s USING (
    public.app_is_seeding() OR (SELECT public.identity_signed_job())
    OR public.identity_delegation_party(delegation_id))', roles);
  EXECUTE format('DROP POLICY IF EXISTS rls_identity_select_restrictive ON public.delegation_regions');
  EXECUTE format('CREATE POLICY rls_identity_select ON public.delegation_regions FOR SELECT TO %s USING (
    public.app_is_seeding() OR (SELECT public.identity_signed_job())
    OR public.identity_delegation_party(delegation_id))', roles);
  EXECUTE format('CREATE POLICY rls_identity_select_restrictive ON public.delegation_regions AS RESTRICTIVE FOR SELECT TO %s USING (
    public.app_is_seeding() OR (SELECT public.identity_signed_job())
    OR public.identity_delegation_party(delegation_id))', roles);
  EXECUTE format('DROP POLICY IF EXISTS rls_identity_select_restrictive ON public.user_role_assignments');
  EXECUTE format('CREATE POLICY rls_identity_select ON public.user_role_assignments FOR SELECT TO %s USING (
    public.app_is_seeding() OR (SELECT public.identity_signed_job())
    OR ((SELECT public.app_actor()) IS NOT NULL
        AND ((valid_from <= now() AND (valid_to IS NULL OR valid_to > now()))
             OR user_id = (SELECT public.app_actor())
             OR assigned_by = (SELECT public.app_actor())
             OR (SELECT public.identity_actor_admin())))
    OR user_id = (SELECT public.app_ctx_user())
    OR assigned_by = (SELECT public.app_ctx_user()))', roles);
  EXECUTE format('CREATE POLICY rls_identity_select_restrictive ON public.user_role_assignments AS RESTRICTIVE FOR SELECT TO %s USING (
    public.app_is_seeding() OR (SELECT public.identity_signed_job())
    OR ((SELECT public.app_actor()) IS NOT NULL
        AND ((valid_from <= now() AND (valid_to IS NULL OR valid_to > now()))
             OR user_id = (SELECT public.app_actor())
             OR assigned_by = (SELECT public.app_actor())
             OR (SELECT public.identity_actor_admin())))
    OR user_id = (SELECT public.app_ctx_user())
    OR assigned_by = (SELECT public.app_ctx_user()))', roles);
  FOREACH t IN ARRAY ARRAY['user_role_assignment_modules', 'user_role_assignment_profiles',
                           'user_role_assignment_regions', 'user_role_assignment_projects'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS rls_identity_select_restrictive ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_identity_select ON public.%I FOR SELECT TO %s USING (
      public.app_is_seeding() OR (SELECT public.identity_signed_job())
      OR public.identity_assignment_visible(assignment_id))', t, roles);
    EXECUTE format('CREATE POLICY rls_identity_select_restrictive ON public.%I AS RESTRICTIVE FOR SELECT TO %s USING (
      public.app_is_seeding() OR (SELECT public.identity_signed_job())
      OR public.identity_assignment_visible(assignment_id))', t, roles);
  END LOOP;
END $$;

-- Pre-authentication read doors (12622): the request guard resolves a cookie
-- or API token before any actor context exists, so these three narrow
-- SECURITY DEFINER doors replace the direct table reads in
-- session.service.ts / user-state.service.ts. Each is keyed by a secret hash
-- or the already-authenticated user id and returns only its own row/flag.
CREATE OR REPLACE FUNCTION auth_session_load(p_token_hash text)
RETURNS TABLE (id text, auth_method text, csrf_token text, created_at timestamptz,
  last_activity_at timestamptz, expires_at timestamptz, stepup_at timestamptz,
  two_factor boolean, db_now timestamptz, valid boolean, revoked boolean,
  user_id text, user_status text, email text, display_name text,
  employee_id text, phone text, locale text, theme text, ui_brand text, brand text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT s.id::text, s.auth_method::text, s.csrf_token, s.created_at, s.last_activity_at, s.expires_at,
         s.stepup_at, s.two_factor, now(),
         (s.revoked_at IS NULL AND s.expires_at > now() AND s.last_activity_at > now() - make_interval(hours => public.ops_limit('session.idle_hours'))),
         (s.revoked_at IS NOT NULL),
         u.id::text, u.status::text, u.email, u.display_name, u.employee_id, u.phone, u.locale, u.theme,
         u.ui_brand, public.ui_effective_brand(u.ui_brand)
  FROM public.user_sessions s JOIN public.users u ON u.id = s.user_id
  WHERE s.token_hash = p_token_hash
$$;

CREATE OR REPLACE FUNCTION auth_user_load(p_user_id uuid)
RETURNS TABLE (user_id text, user_status text, email text, display_name text,
  employee_id text, phone text, locale text, theme text, ui_brand text, brand text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT u.id::text, u.status::text, u.email, u.display_name, u.employee_id, u.phone,
         u.locale, u.theme, u.ui_brand, public.ui_effective_brand(u.ui_brand)
  FROM public.users u WHERE u.id = p_user_id AND u.deleted_at IS NULL
$$;

CREATE OR REPLACE FUNCTION auth_user_has_assignment(p_user_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.user_role_assignments a
                 WHERE a.user_id = p_user_id AND a.valid_from <= now()
                   AND (a.valid_to IS NULL OR a.valid_to > now()))
$$;

-- Revoke check door: POST /delegations/{id}/revoke must tell an existing
-- delegation the caller may not revoke (403) from an unknown id (404), but a
-- non-party can no longer read the row under the party-scoped policy. This
-- narrow door returns only the delegator and the revoked flag for one id.
CREATE OR REPLACE FUNCTION delegation_revoke_state(p_id uuid)
RETURNS TABLE (from_user_id uuid, revoked boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT d.from_user_id, d.revoked FROM public.delegations d WHERE d.id = p_id
$$;

DO $$
DECLARE f text; owner_role text;
BEGIN
  SELECT rolname INTO owner_role FROM pg_roles
   WHERE rolname IN ('sham_identity_owner', 'pmis_identity_owner', 'sham_definer', 'pmis_definer')
   ORDER BY (rolname LIKE 'sham_identity%') DESC, (rolname LIKE '%identity%') DESC LIMIT 1;
  FOREACH f IN ARRAY ARRAY['identity_actor_admin()', 'identity_signed_job()',
    'identity_delegation_party(uuid)', 'identity_assignment_visible(uuid)',
    'identity_group_member_visible(uuid,uuid,date)',
    'auth_session_load(text)', 'auth_user_load(uuid)', 'auth_user_has_assignment(uuid)',
    'delegation_revoke_state(uuid)'] LOOP
    IF owner_role IS NOT NULL THEN EXECUTE format('ALTER FUNCTION %s OWNER TO %I', f, owner_role); END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f); END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f); END IF;
  END LOOP;
  -- auth_session_load / auth_user_load call ui_effective_brand (0130, owner
  -- definer, EXECUTE for the app role only). Inside a SECURITY DEFINER door
  -- the nested call is checked as the door owner, so without this grant every
  -- sign-in died with 42501 permission denied for ui_effective_brand (the
  -- session was created, then loading it back failed). Grant the door owner
  -- roles, mirroring the ops_limit grants.
  IF to_regprocedure('public.ui_effective_brand(text)') IS NOT NULL THEN
    FOREACH f IN ARRAY ARRAY['sham_identity_owner', 'pmis_identity_owner', 'sham_definer', 'pmis_definer'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = f) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.ui_effective_brand(text) TO %I', f);
      END IF;
    END LOOP;
  END IF;
END $$;

-- Live catalogue assertion: all eleven enabled+forced, no SELECT policy left
-- at USING (true), none applying to PUBLIC — or the migration fails.
DO $$
DECLARE bad text;
BEGIN
  SELECT string_agg(c.relname, ', ' ORDER BY c.relname) INTO bad
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public'
     AND c.relname IN ('users', 'groups', 'group_members', 'delegations', 'delegation_grants',
                       'delegation_regions', 'user_role_assignments', 'user_role_assignment_modules',
                       'user_role_assignment_profiles', 'user_role_assignment_regions',
                       'user_role_assignment_projects')
     AND (NOT (c.relrowsecurity AND c.relforcerowsecurity)
          OR EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid AND p.polcmd = 'r'
                      AND (p.polroles = '{0}' OR pg_get_expr(p.polqual, p.polrelid) = 'true'))
          OR NOT EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid AND p.polcmd = 'r')
          OR NOT EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid AND p.polcmd = 'r'
                          AND NOT p.polpermissive
                          AND pg_get_expr(p.polqual, p.polrelid) <> 'true'));
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION '12622: identity tables without real forced RLS: %', bad;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('identity_rls_real_applied', 'workflow', NULL,
  jsonb_build_object('tables', jsonb_build_array('users','groups','group_members','delegations',
    'delegation_grants','delegation_regions','user_role_assignments','user_role_assignment_modules',
    'user_role_assignment_profiles','user_role_assignment_regions','user_role_assignment_projects'),
    'select_policy', 'fail-closed party-scoped (12622), replacing USING (true) from 12315'),
  'Real identity/delegation RLS read policies with leak tests (migration 12622, ARCH46-22).');
