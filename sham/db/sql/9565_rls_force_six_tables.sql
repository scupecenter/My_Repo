-- 9565_rls_force_six_tables: FORCE row security on the six tables that had ENABLE without FORCE (P-25, sub-item of L11).
-- access_requests, dashboard_share_links, entity_aliases, intake_staged, register_header_aliases and site_weather
-- already have row security enabled; this makes it apply to the table owner too, like the rest of the schema.
-- No access path changes today: the definer doors hold BYPASSRLS, the table owner is the installer superuser, and the
-- app roles keep their existing grants and policies. Verified on a clean build: the doors still answer as sham_definer.
-- Mirror: db/sql/9565_rls_force_six_tables.sql (kept identical to prisma/migrations/9565_rls_force_six_tables/migration.sql).
-- Idempotent: FORCE ROW LEVEL SECURITY is a no-op when already forced.

ALTER TABLE public.access_requests FORCE ROW LEVEL SECURITY;
ALTER TABLE public.dashboard_share_links FORCE ROW LEVEL SECURITY;
ALTER TABLE public.entity_aliases FORCE ROW LEVEL SECURITY;
ALTER TABLE public.intake_staged FORCE ROW LEVEL SECURITY;
ALTER TABLE public.register_header_aliases FORCE ROW LEVEL SECURITY;
ALTER TABLE public.site_weather FORCE ROW LEVEL SECURITY;
