-- 99978_zero_code_starters_portfolios_default: portfolios enabled by default.
-- Mirror: db/sql/99978_zero_code_starters_portfolios_default.sql (identical to
-- prisma/migrations/99978_zero_code_starters_portfolios_default/migration.sql).
-- Late binding: sorts after 2640 (portfolio_json) in lexicographic order.
-- Portfolios group projects directly (no programme layer, no Project Group):
-- the portfolio rollup is on by default on a fresh install and wherever an
-- admin never saved the switch. An explicit admin off (updated_by set with
-- enabled=false) is preserved exactly. Advanced features stay optional in
-- Settings (pmo-features defaults review: portfolios safe_on, enforcement /
-- AI / portal sections keep admin activation). Zero-Code Starters templates
-- live in the Day-0 blueprint catalogue and apply as ordinary automation
-- flows; no new table, permission, grant or engine.
CREATE OR REPLACE FUNCTION portfolio_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record;
BEGIN
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = 'dashboard.portfolio';
  RETURN jsonb_build_object(
    'enabled', CASE
      WHEN s.value ? 'enabled' THEN (s.value ->> 'enabled')::boolean
      ELSE true END,
    'version', CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END,
    'updated_at', CASE WHEN s.updated_by IS NULL THEN NULL ELSE s.updated_at END,
    'updated_by', s.updated_by);
END
$$;
