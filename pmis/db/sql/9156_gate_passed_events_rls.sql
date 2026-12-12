-- 9156_gate_passed_events_rls (review item P-M8): row-level security on gate_passed_events (8108).
--
-- WHY. The table stores every gate-passed event (one row per site, gate and gate date, the emit state of the
-- gate_passed outbound kind). pmis_app had the blanket table grants on it with no row-level security, so any query
-- the app role could run read and wrote every site's rows.
--
-- WHAT THIS CHANGES. Nothing a person can do changes.
--   1. Row-level security is enabled and forced. The table carries site_id and no region column, so the read policy
--      resolves the region through the site - the same region rule as wh_gate_log (0851):
--      app_region_read(false, <region of the site>).
--   2. Writes stay with the definer: gate_passed_scan (owner pmis_definer, BYPASSRLS) is the only writer, exactly as
--      before. pmis_reset_owner is BYPASSRLS, so the data reset path (sites part) is unaffected. pmis_definer gets a
--      policy too, like the other tables closed by grants (0930, 1119).
--   3. app_grants.sql narrows the application role: REVOKE INSERT, UPDATE, DELETE, TRUNCATE on gate_passed_events
--      from pmis_app. SELECT stays (the blanket grant), row-scoped by the policy above.
-- Mirror: db/sql/9156_gate_passed_events_rls.sql (kept identical to prisma/migrations/9156_gate_passed_events_rls/migration.sql).

ALTER TABLE public.gate_passed_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gate_passed_events FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rls_select ON public.gate_passed_events;
CREATE POLICY rls_select ON public.gate_passed_events FOR SELECT
  USING (app_region_read(false, (SELECT s.region_id FROM public.sites s WHERE s.id = gate_passed_events.site_id)));

DROP POLICY IF EXISTS rls_seed_write ON public.gate_passed_events;
CREATE POLICY rls_seed_write ON public.gate_passed_events FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    DROP POLICY IF EXISTS rls_definer ON public.gate_passed_events;
    CREATE POLICY rls_definer ON public.gate_passed_events FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
END $$;
