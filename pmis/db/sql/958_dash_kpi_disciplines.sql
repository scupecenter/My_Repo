-- 0958_dash_kpi_disciplines (contract 0.15.958): the dashboard card "KPI per discipline" (DB-K, DB-X). Mirror: db/sql/958_dash_kpi_disciplines.sql (kept identical).
--
-- Additive: one card code, kpi_disciplines, is added to the dashboard settings catalogue, so the card can be shown, hidden and ordered per tab in
-- Settings > Dashboard like every other card. A card in the catalogue that no saved list names is shown at the end, so the card appears by default.
-- No table, no data, no grant, no permission and no threshold change. The card reads figures the dashboard already returns.

-- The card joins the catalogue by patching the stored function text (as 0302 and 0524 do), never by replacing the whole function.
-- Idempotent: nothing happens when the card is already there. It raises when the anchor is missing.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.dashboard_settings_catalogue()'::regprocedure);
  IF position('"code":"kpi_disciplines"' IN def) = 0 THEN
    IF position('{"code":"regions"' IN def) = 0 THEN RAISE EXCEPTION 'dashboard_settings_catalogue: the regions card was not found'; END IF;
    def := replace(def, '{"code":"regions"', '{"code":"kpi_disciplines","label_en":"KPI tiles per discipline: design, procurement, civil, TE, handover, power and fiber","label_ar":"مؤشرات لكل تخصص: التصميم والمشتريات والمدني والتركيبات والتسليم والكهرباء والألياف"},' || chr(10) || '      {"code":"regions"');
    EXECUTE def;
  END IF;
END $$;
