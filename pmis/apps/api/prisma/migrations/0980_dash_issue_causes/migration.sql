-- 0980_dash_issue_causes (contract 0.15.980): the dashboard card "Issues by cause" (dashboard decision 6, item 2, approved by Ahmed on WhatsApp 2026-11-29 20:58). Mirror: db/sql/980_dash_issue_causes.sql (kept identical).
--
-- Additive: one card code, ops_issue_causes, is added to the dashboard settings catalogue (migration 0108), so the card is shown, hidden and ordered per tab in
-- Settings > Dashboard like every other card. The data is the new read-only GET /issues/stage-causes (every in-delivery site with its current stage cause, counted by
-- the same IssueCategory list as the manual Issues register). No table, no data, no grant, no permission and no threshold changes.

-- The card joins the catalogue by patching the stored function text (as 0302 and 1050 do), never by replacing the whole function. Idempotent.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.dashboard_settings_catalogue()'::regprocedure);
  IF position('"code":"ops_issue_causes"' IN def) = 0 THEN
    IF position('{"code":"regions"' IN def) = 0 THEN RAISE EXCEPTION 'dashboard_settings_catalogue: the regions card was not found'; END IF;
    def := replace(def, '{"code":"regions"', '{"code":"ops_issue_causes","label_en":"Issues by cause: every site in delivery by its current stage cause","label_ar":"المشاكل حسب السبب: كل موقع قيد التنفيذ حسب سبب مرحلته الحالية"},' || chr(10) || '      {"code":"regions"');
    EXECUTE def;
  END IF;
END $$;
