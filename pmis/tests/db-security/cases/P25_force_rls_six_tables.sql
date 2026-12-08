-- Review item P-25 (migration 9392): the six tables that only had ENABLE ROW LEVEL SECURITY are forced too.

-- @case P25-01
-- @title access_requests, dashboard_share_links, entity_aliases, intake_staged, register_header_aliases and site_weather: row security enabled and forced, definer and reset owner still bypass, pmis_app has no new policy
-- @category rls-force
-- @expect output ok
WITH t AS (SELECT unnest(ARRAY['access_requests', 'dashboard_share_links', 'entity_aliases', 'intake_staged', 'register_header_aliases', 'site_weather']) AS n)
SELECT CASE
  WHEN (SELECT count(*) FROM t JOIN pg_class c ON c.oid = ('public.' || t.n)::regclass WHERE c.relrowsecurity AND c.relforcerowsecurity) <> 6 THEN 'not forced'
  WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('pmis_definer', 'pmis_reset_owner', 'pmis_identity_owner') AND NOT rolbypassrls) THEN 'bypass lost'
  WHEN EXISTS (SELECT 1 FROM pg_policies p JOIN t ON t.n = p.tablename WHERE p.schemaname = 'public' AND p.policyname = 'rls_seed_write' AND 'pmis_app' = ANY (p.roles::text[])) THEN 'app policy'
  WHEN (SELECT count(*) FROM pg_policies p JOIN t ON t.n = p.tablename WHERE p.schemaname = 'public' AND p.policyname = 'rls_seed_write') <> 6 THEN 'seed policy'
  ELSE 'ok' END;
-- @end
