-- 1050_dash_ops_hlc_fiber (contract 0.15.1050): the dashboard card "HLC Fiber" as its own card (owner request 2026-11-29, voice note relayed). Mirror: db/sql/1050_dash_ops_hlc_fiber.sql (kept identical).
--
-- Additive: one card code, ops_hlc_fiber, is added to the dashboard settings catalogue (migration 0108), so the card can be shown, hidden and ordered per tab
-- in Settings > Dashboard like every other card. The data is the existing hlc part of GET /dashboard/ops (0.15.201); no table, no data, no grant, no permission
-- and no threshold changes. A card in the catalogue that no saved list names is shown at the end, so the card appears by default.

-- The card joins the catalogue by patching the stored function text (as 0302 does), never by replacing the whole function. Idempotent.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.dashboard_settings_catalogue()'::regprocedure);
  IF position('"code":"ops_hlc_fiber"' IN def) = 0 THEN
    IF position('{"code":"regions"' IN def) = 0 THEN RAISE EXCEPTION 'dashboard_settings_catalogue: the regions card was not found'; END IF;
    def := replace(def, '{"code":"regions"', '{"code":"ops_hlc_fiber","label_en":"HLC Fiber: sites done out of total, waiting by age","label_ar":"ألياف HLC: المواقع المنجزة من الإجمالي والمنتظرة حسب العمر"},' || chr(10) || '      {"code":"regions"');
    EXECUTE def;
  END IF;
END $$;
