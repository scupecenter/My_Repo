-- 202701021830_definer_project_isolation (EXC-2488-DEFINER-DOORS, #2488 review item 2).
-- Mirror: db/sql/202701021830_definer_project_isolation.sql (byte-identical to the prisma migration).
--
-- GAP CLOSED. Migration 9432 isolated direct table access only and stated that SECURITY DEFINER
-- doors (owner sham_definer/pmis_definer, BYPASSRLS) are not isolated; its policy loop also ran
-- once, so tables created later with a uuid site_id got no project_isolation policy unless their
-- own migration repeated it, and tables bound to a project by a uuid project_id with no site_id
-- were never covered at all.
--
-- WHAT THIS ADDS.
--   1. app_project_isolation_require_project(uuid) / _require_site(uuid): the door guard every
--      SECURITY DEFINER door that reads or writes a project- or site-bound row calls first. While
--      isolation is on (9432/9445 switch) a caller who is not a member of that project, not a
--      System Admin and not a background job context is refused with insufficient_privilege.
--      While isolation is off the guard is a no-op, so no door changes behaviour on deploy.
--      The migration/seed session (session_user in a migrator role, or a superuser session) is
--      exempt; session_user is used because current_user inside a definer door is its owner.
--   2. project_isolation_sweep(): re-applies the 9432 restrictive policy to every current public
--      ordinary table with RLS on and a uuid site_id and/or project_id (sites included, projects
--      and project_members excluded as in 9432), and FORCEs row-level security on each table it
--      covers that already carries a permissive policy. Future migrations that add such a table
--      call this sweep instead of copying the policy expression; the static gate
--      tools/checks/check-project-isolation.mjs fails a guarded migration that adds a site- or
--      project-bound table, or a writing definer door over one, without the policy/guard.
--   3. definer_project_isolation_report(): the live inventory of SECURITY DEFINER doors whose
--      body names site_id/project_id and whether the body calls the guard (or the 9432 visible
--      helpers), so the remaining unguarded doors are enumerable instead of a lower-bound count.
--   4. Self-check: after the sweep, RLS tables with a uuid site_id/project_id and no
--      project_isolation policy must count 0, else the migration fails loudly.
-- Grants stay narrow: PUBLIC execute is revoked on the new functions; the guards are executable
-- by the application and definer roles only, the sweep and the report by definer/migrator roles
-- only. No existing policy, grant, function signature or applied migration is changed.
-- Additive and safe to repeat.

CREATE OR REPLACE FUNCTION public.app_project_isolation_require_project(p_project uuid) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.app_project_isolation_on() THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles r WHERE r.rolname = session_user AND r.rolsuper) THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles r WHERE r.rolname IN ('sham_migrator', 'pmis_migrator') AND pg_has_role(session_user, r.oid, 'member')) THEN RETURN; END IF;
  IF public.app_project_visible(p_project) THEN RETURN; END IF;
  RAISE EXCEPTION 'project isolation: caller is not a member of this project' USING ERRCODE = 'insufficient_privilege';
END $$;

CREATE OR REPLACE FUNCTION public.app_project_isolation_require_site(p_site uuid) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.app_project_isolation_on() THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles r WHERE r.rolname = session_user AND r.rolsuper) THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles r WHERE r.rolname IN ('sham_migrator', 'pmis_migrator') AND pg_has_role(session_user, r.oid, 'member')) THEN RETURN; END IF;
  IF public.app_site_project_visible(p_site) THEN RETURN; END IF;
  RAISE EXCEPTION 'project isolation: caller is not a member of this site project' USING ERRCODE = 'insufficient_privilege';
END $$;

CREATE OR REPLACE FUNCTION public.project_isolation_sweep() RETURNS integer
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  t record;
  expr text;
  roles text;
  n integer := 0;
BEGIN
  SELECT string_agg(quote_ident(rolname), ', ' ORDER BY ord) INTO roles
    FROM unnest(ARRAY['sham_app', 'pmis_app', 'sham_migrator', 'pmis_migrator',
                      'sham_reset_owner', 'pmis_reset_owner', 'sham_definer', 'pmis_definer',
                      'sham_identity_owner', 'pmis_identity_owner'])
         WITH ORDINALITY AS want(rolname, ord)
   WHERE EXISTS (SELECT 1 FROM pg_roles WHERE pg_roles.rolname = want.rolname);
  IF roles IS NULL THEN
    RAISE EXCEPTION '202701021830: no application roles exist; refusing the isolation sweep';
  END IF;
  FOR t IN
    SELECT c.relname AS tbl,
           EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'site_id'
                     AND a.atttypid = 'uuid'::regtype AND NOT a.attisdropped) AS has_site,
           EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'project_id'
                     AND a.atttypid = 'uuid'::regtype AND NOT a.attisdropped) AS has_project,
           EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid AND p.polpermissive) AS has_permissive
    FROM pg_class c JOIN pg_namespace ns ON ns.oid = c.relnamespace
    WHERE ns.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity
      AND c.relname NOT IN ('projects', 'project_members')
      AND (c.relname = 'sites'
           OR EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid
                        AND a.attname IN ('site_id', 'project_id')
                        AND a.atttypid = 'uuid'::regtype AND NOT a.attisdropped))
  LOOP
    -- One term per bound column; each term is true while isolation is off or on the seed path,
    -- and narrows to project membership while isolation is on. A table bound by both columns
    -- must satisfy both.
    expr := NULL;
    IF t.tbl = 'sites' OR t.has_project THEN
      expr := '(NOT (SELECT public.app_project_isolation_on()) OR public.app_is_seeding() OR public.app_project_visible(project_id))';
    END IF;
    IF t.has_site THEN
      expr := coalesce(expr || ' AND ', '') ||
        '(NOT (SELECT public.app_project_isolation_on()) OR public.app_is_seeding() OR public.app_site_project_visible(site_id))';
    END IF;
    EXECUTE format('DROP POLICY IF EXISTS project_isolation ON public.%I', t.tbl);
    EXECUTE format('CREATE POLICY project_isolation ON public.%I AS RESTRICTIVE FOR ALL TO %s USING (%s) WITH CHECK (%s)', t.tbl, roles, expr, expr);
    IF t.has_permissive THEN
      EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t.tbl);
    END IF;
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION public.definer_project_isolation_report()
RETURNS TABLE (door text, guarded boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')',
         p.prosrc ~* '(app_project_isolation_require_(project|site)|app_project_visible|app_site_project_visible)\s*\('
  FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
  WHERE ns.nspname = 'public' AND p.prosecdef AND p.prokind = 'f'
    AND p.prosrc ~* '\m(site_id|project_id)\M'
    AND p.proname NOT IN ('app_project_isolation_require_project', 'app_project_isolation_require_site',
                          'app_project_visible', 'app_site_project_visible', 'project_isolation_sweep',
                          'definer_project_isolation_report')
  ORDER BY 2, 1
$$;

DO $$
DECLARE
  f text;
  missing integer;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.app_project_isolation_require_project(uuid)',
    'public.app_project_isolation_require_site(uuid)',
    'public.project_isolation_sweep()',
    'public.definer_project_isolation_report()'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
    ELSIF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
      EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    END IF;
  END LOOP;
  -- The door guards run inside application-called definer doors: app roles may execute them.
  FOREACH f IN ARRAY ARRAY['sham_app', 'pmis_app'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = f) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.app_project_isolation_require_project(uuid), public.app_project_isolation_require_site(uuid) TO %I', f);
    END IF;
  END LOOP;
  -- The sweep and the inventory are operator tools: migrator roles only, never the app role.
  FOREACH f IN ARRAY ARRAY['sham_migrator', 'pmis_migrator'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = f) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.project_isolation_sweep(), public.definer_project_isolation_report() TO %I', f);
    END IF;
  END LOOP;

  PERFORM public.project_isolation_sweep();

  SELECT count(*) INTO missing
  FROM pg_class c JOIN pg_namespace ns ON ns.oid = c.relnamespace
  WHERE ns.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity
    AND c.relname NOT IN ('projects', 'project_members')
    AND (c.relname = 'sites'
         OR EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid
                      AND a.attname IN ('site_id', 'project_id')
                      AND a.atttypid = 'uuid'::regtype AND NOT a.attisdropped))
    AND NOT EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid AND p.polname = 'project_isolation');
  IF missing <> 0 THEN
    RAISE EXCEPTION '202701021830: % site/project-bound RLS table(s) still lack a project_isolation policy', missing;
  END IF;
END $$;
