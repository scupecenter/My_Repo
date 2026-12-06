-- 7214: the Dashboard cards "partners" (SC-26) and "partnerbars" (SC-27), endpoint of 7213, join the card catalogue of Settings, Screens, Dashboard.
-- Patches the stored text of dashboard_settings_catalogue() in place (never replaces it): adds each card before the regions card only when missing. Safe to run twice.
-- The page shows a card only on the tabs whose layout lists it (off by default); no layout, setting or grant changes here.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.dashboard_settings_catalogue()'::regprocedure);
  IF position('"code":"partners"' IN def) = 0 THEN
    IF position('{"code":"regions"' IN def) = 0 THEN RAISE EXCEPTION 'dashboard_settings_catalogue: the regions card was not found'; END IF;
    def := replace(def, '{"code":"regions"', '{"code":"partners","label_en":"Partners scorecard: contractor and vendor","label_ar":"بطاقة أداء الشركاء: المقاول والمورد"},' || chr(10) || '      {"code":"regions"');
    EXECUTE def;
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.dashboard_settings_catalogue()'::regprocedure);
  IF position('"code":"partnerbars"' IN def) = 0 THEN
    IF position('{"code":"regions"' IN def) = 0 THEN RAISE EXCEPTION 'dashboard_settings_catalogue: the regions card was not found'; END IF;
    def := replace(def, '{"code":"regions"', '{"code":"partnerbars","label_en":"Partner progress by milestone","label_ar":"تقدم الشركاء حسب المرحلة"},' || chr(10) || '      {"code":"regions"');
    EXECUTE def;
  END IF;
END $$;
