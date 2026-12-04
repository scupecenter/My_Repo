-- 7206: the Dashboard card "checkpoints" (detailed checkpoints, SC-13, read from the pipeline the dashboard already returns) joins the card catalogue of Settings, Screens, Dashboard.
-- Patches the stored text of dashboard_settings_catalogue() in place (never replaces it): adds the card before the regions card only when missing. Safe to run twice.
-- The page shows the card only on the tabs whose layout lists it (off by default); no layout, setting or grant changes here.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.dashboard_settings_catalogue()'::regprocedure);
  IF position('"code":"checkpoints"' IN def) = 0 THEN
    IF position('{"code":"regions"' IN def) = 0 THEN RAISE EXCEPTION 'dashboard_settings_catalogue: the regions card was not found'; END IF;
    def := replace(def, '{"code":"regions"', '{"code":"checkpoints","label_en":"Detailed checkpoints: done, in work, waiting and blocked per step","label_ar":"نقاط التحقق التفصيلية: المنجز وقيد العمل وبانتظار ومتعثر لكل خطوة"},' || chr(10) || '      {"code":"regions"');
    EXECUTE def;
  END IF;
END $$;
