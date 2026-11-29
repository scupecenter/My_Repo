-- 0891_dash_registers_open (contract 0.15.891): the dashboard card "Open work in every register" (L4). Mirror: db/sql/891_dash_registers_open.sql (kept identical).
--
-- Additive: one card code, ops_registers, is added to the dashboard settings catalogue (migration 0108), so the card can be shown, hidden and ordered per tab in Settings > Dashboard
-- like every other ops card; the stored function text is patched, never replaced whole, so every other card stays. A card in the catalogue that no saved list names is shown at the
-- end, so it appears by default. No table, no data, no grant, no permission. Read only: the card reads register_records of every register of register_definitions.

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.dashboard_settings_catalogue()'::regprocedure);
  IF position('"code":"ops_registers"' IN def) = 0 THEN
    IF position('{"code":"regions"' IN def) = 0 THEN RAISE EXCEPTION 'dashboard_settings_catalogue: the regions card was not found'; END IF;
    def := replace(def, '{"code":"regions"', '{"code":"ops_registers","label_en":"Open work in every register","label_ar":"العمل المفتوح في كل سجل"},' || chr(10) || '      {"code":"regions"');
    EXECUTE def;
  END IF;
END $$;
