-- 0950_dash_progress_groups (R2-3, contract 0.15.950): the dashboard card "Progress by region and contractor" (planned against earned).
-- Mirror: db/sql/950_dash_progress_groups.sql (kept identical).
--
-- WHAT THIS ADDS (additive; no table, setting, grant or other function changes).
--   The card code ops_progress_groups in the dashboard settings catalogue (migration 0108), so it is shown, hidden and ordered per tab in
--   Settings > Dashboard like every other card. The card reads GET /dashboard/progress-groups, which only reads existing data
--   (approved baseline entries and approved milestone tasks). No permission, grant or threshold changes.

SELECT set_config('app.region_ids', '*', true);

-- Patches the stored function text (as 0810 does), never replaces the whole function. Idempotent.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.dashboard_settings_catalogue()'::regprocedure);
  IF position('"code":"ops_progress_groups"' IN def) = 0 THEN
    IF position('{"code":"regions"' IN def) = 0 THEN RAISE EXCEPTION 'dashboard_settings_catalogue: the regions card was not found'; END IF;
    def := replace(def, '{"code":"regions"', '{"code":"ops_progress_groups","label_en":"Progress by region and contractor: planned vs earned","label_ar":"التقدم حسب المنطقة والمقاول: المخطط مقابل المحقق"},' || chr(10) || '      {"code":"regions"');
    EXECUTE def;
  END IF;
END $$;
