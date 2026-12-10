-- 1052_dash_ops_cpi (contract 0.15.1055): the dashboard card "CPI" (cost performance index), a card of the dashboard card catalogue. Mirror: apps/api/prisma/migrations/1052_dash_ops_cpi/migration.sql (byte-identical).
--
-- Additive: one card code, ops_cpi, is added to the dashboard settings catalogue (migration 0108), so the card can be shown, hidden and ordered per tab
-- in Settings > Dashboard like every other card. The data is the existing Finance hub budget report (GET /finance-hub/budget); no table, no data, no grant,
-- no permission and no threshold changes. A card in the catalogue that no saved list names is shown at the end, so the card appears by default for those
-- who may read the report (it renders nothing otherwise).

-- The card joins the catalogue by patching the stored function text (as 0302 does), never by replacing the whole function. Idempotent.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.dashboard_settings_catalogue()'::regprocedure);
  IF position('"code":"ops_cpi"' IN def) = 0 THEN
    IF position('{"code":"regions"' IN def) = 0 THEN RAISE EXCEPTION 'dashboard_settings_catalogue: the regions card was not found'; END IF;
    def := replace(def, '{"code":"regions"', '{"code":"ops_cpi","label_en":"CPI: earned value against actual cost","label_ar":"CPI: القيمة المنجزة مقابل التكلفة الفعلية"},' || chr(10) || '      {"code":"regions"');
    EXECUTE def;
  END IF;
END $$;
