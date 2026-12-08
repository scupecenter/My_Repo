-- 7212: the Dashboard card "whunits" (WH complete units, PX-07, endpoint of 7211) joins the card catalogue of Settings, Screens, Dashboard.
-- Patches the stored text of dashboard_settings_catalogue() in place (never replaces it): adds the card before the regions card only when missing. Safe to run twice.
-- The page shows the card only on the tabs whose layout lists it (off by default); no layout, setting or grant changes here.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.dashboard_settings_catalogue()'::regprocedure);
  IF position('"code":"whunits"' IN def) = 0 THEN
    IF position('{"code":"regions"' IN def) = 0 THEN RAISE EXCEPTION 'dashboard_settings_catalogue: the regions card was not found'; END IF;
    def := replace(def, '{"code":"regions"', '{"code":"whunits","label_en":"WH complete units: need, dispatched, available, shortfall","label_ar":"وحدات المستودع الكاملة: الاحتياج والمرسل والمتاح والعجز"},' || chr(10) || '      {"code":"regions"');
    EXECUTE def;
  END IF;
END $$;
