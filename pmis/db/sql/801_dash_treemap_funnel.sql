-- 0802: the Dashboard cards "sites_treemap" and "pipeline_funnel" (dashboard items, treemap and funnel) join the card catalogue of Settings, Screens, Dashboard.
--
-- WHAT. Patches the stored text of dashboard_settings_catalogue() in place (never replaces the function): adds the two cards before the regions card, only when missing.
-- Safe to run twice. No table, no permission, no data change. The cards read the numbers the dashboard already returns (regions, headline milestones).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.dashboard_settings_catalogue()'::regprocedure);
  IF position('"code":"sites_treemap"' IN def) = 0 THEN
    IF position('{"code":"regions"' IN def) = 0 THEN RAISE EXCEPTION 'dashboard_settings_catalogue: the regions card was not found'; END IF;
    def := replace(def, '{"code":"regions"', '{"code":"sites_treemap","label_en":"Treemap: sites by region and status","label_ar":"خريطة شجرية: المواقع حسب المنطقة والحالة"},' || chr(10) || '      {"code":"pipeline_funnel","label_en":"Pipeline funnel","label_ar":"قمع المسار"},' || chr(10) || '      {"code":"regions"');
    EXECUTE def;
  END IF;
END $$;
