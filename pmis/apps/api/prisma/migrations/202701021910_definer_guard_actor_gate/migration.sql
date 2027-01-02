-- 202701021910_definer_guard_actor_gate (EXC-2488-DEFINER-DOORS, #4700 CI repair).
-- Mirror: db/sql/202701021910_definer_guard_actor_gate.sql (byte-identical to the prisma migration).
--
-- DEFECT IN 202701021830. The door guards exempted the migration/seed session by session_user
-- alone (superuser session, or sham_migrator member). session_user is the login role, so any
-- session whose login is a superuser or migrator member bypassed the guard even while acting for
-- a signed-in outsider: the API test session (superuser login, SET LOCAL ROLE sham_app, signed
-- outsider context) was admitted instead of refused with insufficient_privilege. That is a real
-- isolation hole wherever the application login is privileged, not only a test artefact.
--
-- FIX. The seed exemption now also requires that no signed actor context is present
-- (app_ctx_user() IS NULL): a migration/seed session carries no person, a signed-in caller
-- always does, so a person can never ride the seed path. Member, System Admin, background-job
-- and project-less access still pass through app_project_visible/app_site_project_visible first,
-- and an application session with no context and an unprivileged login still fails closed.
-- Signatures, owner and grants are re-asserted narrow (PUBLIC revoked, sham_app/sham_definer
-- execute only). No table, policy or applied migration is changed. Additive and safe to repeat.

CREATE OR REPLACE FUNCTION public.app_project_isolation_require_project(p_project uuid) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.app_project_isolation_on() THEN RETURN; END IF;
  IF public.app_project_visible(p_project) THEN RETURN; END IF;
  IF public.app_ctx_user() IS NULL
     AND (EXISTS (SELECT 1 FROM pg_roles r WHERE r.rolname = session_user AND r.rolsuper)
          OR EXISTS (SELECT 1 FROM pg_roles r WHERE r.rolname = 'sham_migrator'
                       AND pg_has_role(session_user, r.oid, 'member'))) THEN RETURN; END IF;
  RAISE EXCEPTION 'project isolation: caller is not a member of this project' USING ERRCODE = 'insufficient_privilege';
END $$;

CREATE OR REPLACE FUNCTION public.app_project_isolation_require_site(p_site uuid) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.app_project_isolation_on() THEN RETURN; END IF;
  IF public.app_site_project_visible(p_site) THEN RETURN; END IF;
  IF public.app_ctx_user() IS NULL
     AND (EXISTS (SELECT 1 FROM pg_roles r WHERE r.rolname = session_user AND r.rolsuper)
          OR EXISTS (SELECT 1 FROM pg_roles r WHERE r.rolname = 'sham_migrator'
                       AND pg_has_role(session_user, r.oid, 'member'))) THEN RETURN; END IF;
  RAISE EXCEPTION 'project isolation: caller is not a member of this site project' USING ERRCODE = 'insufficient_privilege';
END $$;

DO $$
DECLARE
  f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.app_project_isolation_require_project(uuid)',
    'public.app_project_isolation_require_site(uuid)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f);
    END IF;
  END LOOP;
END $$;
