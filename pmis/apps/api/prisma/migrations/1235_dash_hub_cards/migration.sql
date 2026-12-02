-- 1235: the Dashboard card "hub_cards" (hub tiles, FINAL-D1) joins the card catalogue of Settings, Screens, Dashboard.
--
-- WHAT. Patches the stored text of dashboard_settings_catalogue() in place (never replaces the function): adds the card before the regions card, only when missing.
-- Safe to run twice. No table, no permission, no data change. The card reads the numbers GET /dashboard/ops already returns. It shows on a tab only after an admin adds it there.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.dashboard_settings_catalogue()'::regprocedure);
  IF position('"code":"hub_cards"' IN def) = 0 THEN
    IF position('{"code":"regions"' IN def) = 0 THEN RAISE EXCEPTION 'dashboard_settings_catalogue: the regions card was not found'; END IF;
    def := replace(def, '{"code":"regions"', '{"code":"hub_cards","label_en":"Hub tiles: open work, stock, quality, safety, test pass rate, contractors, finance","label_ar":"بطاقات المراكز: العمل المفتوح والمخزون والجودة والسلامة ونسبة نجاح الاختبار والمقاولون والمالية"},' || chr(10) || '      {"code":"regions"');
    EXECUTE def;
  END IF;
END $$;
