-- 7203: the Dashboard card "slips" (biggest slips, SC-18, endpoint of 7202) joins the card catalogue of Settings, Screens, Dashboard.
-- Patches the stored text of dashboard_settings_catalogue() in place (never replaces it): adds the card before the regions card only when missing. Safe to run twice.
-- The page shows the card only on the tabs whose layout lists it (off by default); no layout, setting or grant changes here.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.dashboard_settings_catalogue()'::regprocedure);
  IF position('"code":"slips"' IN def) = 0 THEN
    IF position('{"code":"regions"' IN def) = 0 THEN RAISE EXCEPTION 'dashboard_settings_catalogue: the regions card was not found'; END IF;
    def := replace(def, '{"code":"regions"', '{"code":"slips","label_en":"Biggest slips: milestones behind their baseline","label_ar":"أكبر التأخيرات: مراحل متأخرة عن خط الأساس"},' || chr(10) || '      {"code":"regions"');
    EXECUTE def;
  END IF;
END $$;
