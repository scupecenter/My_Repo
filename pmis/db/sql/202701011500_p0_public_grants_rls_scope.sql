-- 202701011500_p0_public_grants_rls_scope (P0 batch 1, items 1+2 of the
-- full-incomplete-code audit, main 55ec76593644): close the two PUBLIC
-- EXECUTE grants and the permissive sham_app RLS policies the audit proved.
-- Mirror: db/sql/202701011500_p0_public_grants_rls_scope.sql (byte-identical).
--
-- Item 1 (broad grants): data_reset_deleting() (0146) and system_user_id()
-- (1368) were GRANT EXECUTE ... TO PUBLIC. Neither reads or writes caller
-- data (one answers "is this transaction inside the running data reset",
-- the other returns the internal System actor id), but PUBLIC means every
-- present and future database role, so both are narrowed to the named
-- roles that actually reach them: the app roles (guard triggers evaluate
-- data_reset_deleting() in the deleting session; invoker doors resolve
-- system_user_id()), the definer owners (SECURITY DEFINER callers run as
-- them), the reset owners (the reset itself), the identity owners
-- (idm_data_reset_identity is SECURITY DEFINER and calls
-- data_reset_deleting() as sham_identity_owner/pmis_identity_owner) and
-- the migrator roles (invoker guards may run as sham_migrator/
-- pmis_migrator during migration). No applied migration is
-- edited; this follow-up migration is the only change, and app_grants.sql
-- re-asserts the same narrowing on every deployment.
--
-- Item 2 (permissive RLS): pmo_contracts / pmo_contract_amendments carried
-- FOR ALL TO sham_app USING (true) WITH CHECK (true), pmo_contract_events
-- SELECT/INSERT WITH CHECK (true) (9636), and pmo_wiring_checks SELECT
-- USING (true) with no TO role plus INSERT TO sham_app WITH CHECK (true)
-- (9614). Any sham_app session could therefore read and write every
-- contract regardless of the caller's contract_lifecycle grant or regions,
-- and forge wiring-check journal rows. The policies below replace them
-- with the same scope the API already enforces, judged in the database:
--   * contracts: the caller must hold the matching contract_lifecycle
--     action (view/create/edit-or-approve/delete) and, when the contract
--     sits on a site, that site's region must be inside the caller's
--     regions for the action (wf_actor_regions, the tuple-bound resolver
--     AccessService.regions() reads; NULL = every region). A contract
--     with no site is visible to grant holders, exactly as the service's
--     regionFilter already treats it. SELECT additionally admits an
--     invoices-view holder inside their invoice regions, because the
--     finance payment-milestone door existence-checks a contract id the
--     caller supplied; it can read no contract outside those regions.
--   * amendments/events: the parent contract's scope decides, with the
--     matching action; events stay append-only (SELECT/INSERT only) and
--     an inserted event must name the acting user.
--   * wiring checks: admin.settings view holders only (the service's
--     requireModuleView door for both read and verify), and an inserted
--     journal row must name the acting user as checked_by.
-- Seeding/migration sessions (app_is_seeding()) keep their existing path.
-- The definer and reset roles keep their table grants; FORCE RLS and the
-- append-only revokes from 9614/9636 are untouched.

SELECT set_config('app.region_ids', '*', true);

-- ---------------------------------------------------------------------------
-- Item 1: PUBLIC EXECUTE -> named roles only.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  r text;
BEGIN
  REVOKE ALL ON FUNCTION public.data_reset_deleting() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.system_user_id() FROM PUBLIC;
  FOREACH r IN ARRAY ARRAY['sham_app', 'pmis_app', 'sham_definer', 'pmis_definer',
                           'sham_reset_owner', 'pmis_reset_owner',
                           'sham_identity_owner', 'pmis_identity_owner',
                           'sham_migrator', 'pmis_migrator'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.data_reset_deleting() TO %I', r);
    END IF;
  END LOOP;
  FOREACH r IN ARRAY ARRAY['sham_app', 'pmis_app', 'sham_definer', 'pmis_definer'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.system_user_id() TO %I', r);
    END IF;
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- Item 2 helpers: one scope judge per shape, SECURITY DEFINER so the sites /
-- contracts lookup is not itself filtered by the caller's RLS (the judge
-- re-checks grant + region explicitly, so definer rights widen nothing).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.pmo_contract_scope_ok(p_site_id uuid, p_action text)
RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  a uuid := public.app_actor();
  regs int[];
  site_region int;
BEGIN
  IF public.app_is_seeding() THEN RETURN true; END IF;
  IF a IS NULL THEN RETURN false; END IF;
  IF public.app_has_permission(a, 'contract_lifecycle', p_action::"PermissionAction") THEN
    regs := public.wf_actor_regions('contract_lifecycle', p_action::"PermissionAction");
  ELSIF p_action = 'view' AND public.app_has_permission(a, 'invoices', 'view') THEN
    regs := public.wf_actor_regions('invoices', 'view');
  ELSE
    RETURN false;
  END IF;
  IF p_site_id IS NULL OR regs IS NULL THEN RETURN true; END IF;
  SELECT s.region_id INTO site_region FROM public.sites s WHERE s.id = p_site_id;
  RETURN site_region IS NOT NULL AND site_region = ANY (regs);
END $$;

CREATE OR REPLACE FUNCTION public.pmo_contract_child_scope_ok(p_contract_id uuid, p_action text)
RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_site_id uuid;
BEGIN
  IF public.app_is_seeding() THEN RETURN true; END IF;
  SELECT c.site_id INTO v_site_id FROM public.pmo_contracts c WHERE c.id = p_contract_id;
  IF NOT FOUND THEN RETURN false; END IF;
  RETURN public.pmo_contract_scope_ok(v_site_id, p_action);
END $$;

DO $$
DECLARE
  r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['sham_definer', 'pmis_definer'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('ALTER FUNCTION public.pmo_contract_scope_ok(uuid, text) OWNER TO %I', r);
      EXECUTE format('ALTER FUNCTION public.pmo_contract_child_scope_ok(uuid, text) OWNER TO %I', r);
      EXIT;
    END IF;
  END LOOP;
  REVOKE ALL ON FUNCTION public.pmo_contract_scope_ok(uuid, text) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.pmo_contract_child_scope_ok(uuid, text) FROM PUBLIC;
  FOREACH r IN ARRAY ARRAY['sham_app', 'pmis_app', 'sham_definer', 'pmis_definer'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.pmo_contract_scope_ok(uuid, text) TO %I', r);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.pmo_contract_child_scope_ok(uuid, text) TO %I', r);
    END IF;
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- Item 2 policies: drop the permissive set, create the scoped set.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS pmo_contracts_app ON public.pmo_contracts;
DROP POLICY IF EXISTS pmo_contract_amendments_app ON public.pmo_contract_amendments;
DROP POLICY IF EXISTS pmo_contract_events_app_select ON public.pmo_contract_events;
DROP POLICY IF EXISTS pmo_contract_events_app_insert ON public.pmo_contract_events;
DROP POLICY IF EXISTS rls_select ON public.pmo_wiring_checks;
DROP POLICY IF EXISTS rls_insert ON public.pmo_wiring_checks;

CREATE POLICY pmo_contracts_select ON public.pmo_contracts FOR SELECT TO sham_app
  USING (public.pmo_contract_scope_ok(site_id, 'view'));
CREATE POLICY pmo_contracts_insert ON public.pmo_contracts FOR INSERT TO sham_app
  WITH CHECK (public.pmo_contract_scope_ok(site_id, 'create'));
CREATE POLICY pmo_contracts_update ON public.pmo_contracts FOR UPDATE TO sham_app
  USING (public.pmo_contract_scope_ok(site_id, 'edit') OR public.pmo_contract_scope_ok(site_id, 'approve'))
  WITH CHECK (public.pmo_contract_scope_ok(site_id, 'edit') OR public.pmo_contract_scope_ok(site_id, 'approve'));
CREATE POLICY pmo_contracts_delete ON public.pmo_contracts FOR DELETE TO sham_app
  USING (public.pmo_contract_scope_ok(site_id, 'delete'));

CREATE POLICY pmo_contract_amendments_select ON public.pmo_contract_amendments FOR SELECT TO sham_app
  USING (public.pmo_contract_child_scope_ok(contract_id, 'view'));
CREATE POLICY pmo_contract_amendments_insert ON public.pmo_contract_amendments FOR INSERT TO sham_app
  WITH CHECK (public.pmo_contract_child_scope_ok(contract_id, 'edit'));
CREATE POLICY pmo_contract_amendments_update ON public.pmo_contract_amendments FOR UPDATE TO sham_app
  USING (public.pmo_contract_child_scope_ok(contract_id, 'edit') OR public.pmo_contract_child_scope_ok(contract_id, 'approve'))
  WITH CHECK (public.pmo_contract_child_scope_ok(contract_id, 'edit') OR public.pmo_contract_child_scope_ok(contract_id, 'approve'));
CREATE POLICY pmo_contract_amendments_delete ON public.pmo_contract_amendments FOR DELETE TO sham_app
  USING (public.pmo_contract_child_scope_ok(contract_id, 'delete'));

CREATE POLICY pmo_contract_events_select ON public.pmo_contract_events FOR SELECT TO sham_app
  USING (public.pmo_contract_child_scope_ok(contract_id, 'view'));
CREATE POLICY pmo_contract_events_insert ON public.pmo_contract_events FOR INSERT TO sham_app
  WITH CHECK ((public.pmo_contract_child_scope_ok(contract_id, 'create')
               OR public.pmo_contract_child_scope_ok(contract_id, 'edit')
               OR public.pmo_contract_child_scope_ok(contract_id, 'approve'))
              AND actor_id = public.app_actor());

CREATE POLICY pmo_wiring_checks_select ON public.pmo_wiring_checks FOR SELECT TO sham_app
  USING (public.app_is_seeding()
         OR public.app_has_permission(public.app_actor(), 'admin.settings', 'view'));
CREATE POLICY pmo_wiring_checks_insert ON public.pmo_wiring_checks FOR INSERT TO sham_app
  WITH CHECK (public.app_is_seeding()
              OR (public.app_has_permission(public.app_actor(), 'admin.settings', 'view')
                  AND checked_by = public.app_actor()::text));

-- ---------------------------------------------------------------------------
-- Self-check: fail loudly if any permissive policy or PUBLIC grant survives.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  bad int;
BEGIN
  SELECT count(*) INTO bad
    FROM pg_policy pol
    JOIN pg_class c ON c.oid = pol.polrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
   WHERE c.relname IN ('pmo_contracts', 'pmo_contract_amendments',
                       'pmo_contract_events', 'pmo_wiring_checks')
     AND (coalesce(pg_get_expr(pol.polqual, pol.polrelid), '') = 'true'
          OR coalesce(pg_get_expr(pol.polwithcheck, pol.polrelid), '') = 'true');
  IF bad <> 0 THEN
    RAISE EXCEPTION '202701011500: % permissive (true) policy(ies) still on the four P0 tables', bad;
  END IF;
  IF has_function_privilege('public', 'public.data_reset_deleting()', 'EXECUTE')
     OR has_function_privilege('public', 'public.system_user_id()', 'EXECUTE') THEN
    RAISE EXCEPTION '202701011500: PUBLIC still holds EXECUTE on a P0 function';
  END IF;
END $$;
