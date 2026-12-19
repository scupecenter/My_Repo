-- 7215: the Dashboard card "exceptions" (Exceptions & Alerts, PX-06 and DB-05, endpoint GET /dashboard/exceptions, no table) joins the card catalogue of Settings, Screens, Dashboard.
-- Patches the stored text of dashboard_settings_catalogue() in place (never replaces it): adds the card before the regions card only when missing. Safe to run twice.
-- The page shows the card only on the tabs whose layout lists it (off by default); no layout, setting or grant changes here.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.dashboard_settings_catalogue()'::regprocedure);
  IF position('"code":"exceptions"' IN def) = 0 THEN
    IF position('{"code":"regions"' IN def) = 0 THEN RAISE EXCEPTION 'dashboard_settings_catalogue: the regions card was not found'; END IF;
    def := replace(def, '{"code":"regions"', '{"code":"exceptions","label_en":"Exceptions and alerts: area, indicator, base, count","label_ar":"الاستثناءات والتنبيهات: المجال والمؤشر والأساس والعدد"},' || chr(10) || '      {"code":"regions"');
    EXECUTE def;
  END IF;
END $$;
