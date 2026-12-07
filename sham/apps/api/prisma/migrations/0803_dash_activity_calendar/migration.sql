-- 0803: the Dashboard card "activity_calendar" (heat calendar of deliveries, approvals and issues per day) joins the card catalogue of Settings, Screens, Dashboard.
-- Patches the stored text of dashboard_settings_catalogue() in place (never replaces it): adds the card before the regions card only when missing. Safe to run twice.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.dashboard_settings_catalogue()'::regprocedure);
  IF position('"code":"activity_calendar"' IN def) = 0 THEN
    IF position('{"code":"regions"' IN def) = 0 THEN RAISE EXCEPTION 'dashboard_settings_catalogue: the regions card was not found'; END IF;
    def := replace(def, '{"code":"regions"', '{"code":"activity_calendar","label_en":"Activity heat calendar: deliveries, approvals and issues per day","label_ar":"تقويم النشاط الحراري: التسليمات والموافقات والقضايا يوميًا"},' || chr(10) || '      {"code":"regions"');
    EXECUTE def;
  END IF;
END $$;
