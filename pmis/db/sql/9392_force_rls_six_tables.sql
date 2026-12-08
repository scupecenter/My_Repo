-- 9392_force_rls_six_tables (review item P-25): FORCE ROW LEVEL SECURITY on six tables that only had ENABLE.
--
-- WHY. access_requests (873), dashboard_share_links (1119), entity_aliases (930), intake_staged (1629),
-- register_header_aliases (1621) and site_weather (2770) have row-level security enabled but not forced, so the table
-- owner (the migration role) read and wrote them outside the policies. The other closed tables are forced (0122, 9156).
--
-- WHAT THIS CHANGES. Nothing a person can do changes.
--   1. ENABLE and FORCE ROW LEVEL SECURITY on the six tables (idempotent).
--   2. pmis_definer, pmis_identity_owner and pmis_reset_owner are BYPASSRLS, which also bypasses FORCE, so the definer
--      doors and the data reset path are unaffected. Superusers bypass too (CI).
--   3. The migration and seed role (pmis_migrator, app_is_seeding()) gets the rls_seed_write policy, as on
--      gate_passed_events (9156), so a non-superuser deploy login that owns a table keeps the access it had. It is
--      the same role that bypassed the policies as owner before; pmis_app gets nothing new: no grant, no policy.
--   4. A guard fails the migration if any of the six tables is not forced afterwards.
-- Mirror: db/sql/9392_force_rls_six_tables.sql (kept identical to prisma/migrations/9392_force_rls_six_tables/migration.sql).

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['access_requests', 'dashboard_share_links', 'entity_aliases', 'intake_staged', 'register_header_aliases', 'site_weather'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_seed_write ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_seed_write ON public.%I FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding())', t);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_class c
              WHERE c.oid = ANY (ARRAY['public.access_requests'::regclass, 'public.dashboard_share_links'::regclass, 'public.entity_aliases'::regclass,
                                       'public.intake_staged'::regclass, 'public.register_header_aliases'::regclass, 'public.site_weather'::regclass])
                AND NOT (c.relrowsecurity AND c.relforcerowsecurity)) THEN
    RAISE EXCEPTION '9392: row-level security is not enabled and forced on all six tables';
  END IF;
END $$;
