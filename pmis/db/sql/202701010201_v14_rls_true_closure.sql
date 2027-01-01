-- 202701010201_v14_rls_true_closure (V14-14A): no unconditional RLS policy
-- remains in the live catalogue. Mirror:
-- db/sql/202701010201_v14_rls_true_closure.sql (byte-identical).
--
-- Live classification on main 056978973a03 (1240 migrations replayed,
-- pg_policies): 1348 policies, 525 with qual or with_check = 'true'
-- (ALL 283, SELECT 229, UPDATE 9, INSERT 3, DELETE 1; all PERMISSIVE).
-- 379 name only definer/reset/migrator owner roles; 146 also name the
-- application role, and 105 of those are grant-reachable by sham_app
-- (103 SELECT plus the pmo_contracts / pmo_contract_amendments FOR ALL
-- write policies and the pmo_contract_events / pmo_wiring_checks INSERT
-- policies). A true predicate binds nobody: with no verified actor and
-- no signed job the application role could read settings, attachments,
-- external parties, permission grants and search entries of every
-- region, and write pmo contracts of any site. CORE-14 (#4617) closes
-- the former allow-list tables and region-rules true read policies
-- that carry a region/site column, but leaves the unconditional write check and
-- every catalogue/owner/signed-in true policy unconditional.
--
-- This sweep rewrites every remaining true predicate, whatever role it
-- names, to an explicit guard: a signed-in or signing-in user
-- (app_ctx_user()), a signed system job (app_is_system_job()) or the
-- migrator seeding path (app_is_seeding()) is required, and where the
-- table carries a scope column the row must also be in the actor's
-- region set: region_id directly, site_id through sites.region_id,
-- project_id through projects.region_id, contract_id through the
-- contract's site. A NULL scope column stays visible to a signed
-- actor (global catalogue rows); an all-regions context, a signed job
-- and seeding pass the scope test. Definer doors keep working because
-- they run under the same signed actor/job context they already
-- require; no door gains a new unconditional path.
-- Self-check: v14_true_policy_count() must be 0 after the sweep.
SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION public.v14_true_policy_count() RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT count(*)::int
    FROM pg_policy pol
    JOIN pg_class c ON c.oid = pol.polrelid
    JOIN pg_namespace ns ON ns.oid = c.relnamespace AND ns.nspname = 'public'
   WHERE c.relkind IN ('r', 'p')
     AND (pg_get_expr(pol.polqual, pol.polrelid) = 'true'
          OR pg_get_expr(pol.polwithcheck, pol.polrelid) = 'true')
$$;
REVOKE ALL ON FUNCTION public.v14_true_policy_count() FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.v14_rls_true_sweep() RETURNS integer
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $v14$
DECLARE
  r record;
  guard text := '(public.app_ctx_user() IS NOT NULL '
             || 'OR public.app_is_system_job() '
             || 'OR public.app_is_seeding())';
  scope text;
  pred text;
  stmt text;
  changed integer := 0;
BEGIN
  FOR r IN
    SELECT c.relname AS tbl, p.polname AS name, p.polcmd AS cmd,
           pg_get_expr(p.polqual, p.polrelid) AS qual,
           pg_get_expr(p.polwithcheck, p.polrelid) AS with_check,
           EXISTS (SELECT 1 FROM information_schema.columns col
                    WHERE col.table_schema = 'public' AND col.table_name = c.relname
                      AND col.column_name = 'region_id' AND col.data_type = 'integer') AS has_region,
           EXISTS (SELECT 1 FROM information_schema.columns col
                    WHERE col.table_schema = 'public' AND col.table_name = c.relname
                      AND col.column_name = 'site_id' AND col.data_type = 'uuid') AS has_site,
           EXISTS (SELECT 1 FROM information_schema.columns col
                    WHERE col.table_schema = 'public' AND col.table_name = c.relname
                      AND col.column_name = 'project_id' AND col.data_type = 'uuid') AS has_project,
           EXISTS (SELECT 1 FROM information_schema.columns col
                    WHERE col.table_schema = 'public' AND col.table_name = c.relname
                      AND col.column_name = 'contract_id' AND col.data_type = 'uuid') AS has_contract
      FROM pg_class c
      JOIN pg_namespace ns ON ns.oid = c.relnamespace AND ns.nspname = 'public'
      JOIN pg_policy p ON p.polrelid = c.oid
     WHERE c.relkind IN ('r', 'p')
       AND (pg_get_expr(p.polqual, p.polrelid) = 'true'
            OR pg_get_expr(p.polwithcheck, p.polrelid) = 'true')
     ORDER BY c.relname, p.polname
  LOOP
    scope := CASE
      WHEN r.has_region THEN
        '(region_id IS NULL OR public.app_ctx_rset() @> ARRAY[-1] '
        || 'OR region_id = ANY (public.app_ctx_rset()) '
        || 'OR public.app_is_system_job() OR public.app_is_seeding())'
      WHEN r.has_site THEN
        '(site_id IS NULL OR public.app_ctx_rset() @> ARRAY[-1] '
        || 'OR EXISTS (SELECT 1 FROM public.sites s WHERE s.id = site_id '
        || 'AND (s.region_id IS NULL OR s.region_id = ANY (public.app_ctx_rset()))) '
        || 'OR public.app_is_system_job() OR public.app_is_seeding())'
      WHEN r.has_project THEN
        '(project_id IS NULL OR public.app_ctx_rset() @> ARRAY[-1] '
        || 'OR EXISTS (SELECT 1 FROM public.projects p WHERE p.id = project_id '
        || 'AND (p.region_id IS NULL OR p.region_id = ANY (public.app_ctx_rset()))) '
        || 'OR public.app_is_system_job() OR public.app_is_seeding())'
      WHEN r.has_contract THEN
        '(contract_id IS NULL OR public.app_ctx_rset() @> ARRAY[-1] '
        || 'OR EXISTS (SELECT 1 FROM public.pmo_contracts ct '
        || 'LEFT JOIN public.sites s ON s.id = ct.site_id '
        || 'WHERE ct.id = contract_id '
        || 'AND (ct.site_id IS NULL OR s.region_id IS NULL '
        || 'OR s.region_id = ANY (public.app_ctx_rset()))) '
        || 'OR public.app_is_system_job() OR public.app_is_seeding())'
      ELSE 'true'
    END;
    pred := guard || ' AND ' || scope;
    stmt := format('ALTER POLICY %I ON public.%I', r.name, r.tbl);
    IF r.qual = 'true' THEN
      stmt := stmt || format(' USING (%s)', pred);
    END IF;
    IF r.with_check = 'true' THEN
      stmt := stmt || format(' WITH CHECK (%s)', pred);
    END IF;
    EXECUTE stmt;
    changed := changed + 1;
  END LOOP;
  RETURN changed;
END
$v14$;
REVOKE ALL ON FUNCTION public.v14_rls_true_sweep() FROM PUBLIC;

DO $$
DECLARE
  changed integer;
  left_true integer;
BEGIN
  changed := public.v14_rls_true_sweep();
  left_true := public.v14_true_policy_count();
  IF left_true <> 0 THEN
    RAISE EXCEPTION 'V14-14A: % unconditional RLS polic(ies) still live after rewriting %', left_true, changed;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.v14_true_policy_count() TO sham_app;
  END IF;
END $$;
