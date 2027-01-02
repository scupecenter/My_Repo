-- 9999_site_health_card (contract 0.15.9999): the dashboard card "Site health" (code site_health) joins the settings catalogue, so it can be shown, hidden
-- and ordered per tab in Settings > Dashboard and in the personal layouts. Mirror: db/sql/9999_site_health_card.sql (kept byte-identical).
-- Catalogue only: no table, setting, function, grant or permission. The card reads GET /dashboard/site-health, whose colours come from the shared
-- thresholds store (Settings > RAG thresholds, the site_* contexts); a card no saved list names is shown at the end.
-- Idempotent (the catalogue function accumulates: patched, never redefined).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.dashboard_settings_catalogue()'::regprocedure);
  IF position('"code":"site_health"' IN def) = 0 THEN
    IF position('{"code":"regions"' IN def) = 0 THEN RAISE EXCEPTION 'dashboard_settings_catalogue: the regions card was not found'; END IF;
    def := replace(def, '{"code":"regions"', '{"code":"site_health","label_en":"Site health: one colour per site","label_ar":"صحة المواقع: لون لكل موقع"},{"code":"regions"');
    EXECUTE def;
  END IF;
END $$;
