-- 1056_budget_category (contract 0.15.1061): a budget line can carry a category from the editable list BudgetCategory (Settings, Lists: add, edit, disable).
-- Mirror: apps/api/prisma/migrations/1056_budget_category/migration.sql (kept byte-identical).
-- Additive: the list with four starting values, and admin_set_finance_budgets (migration 0673) patched by its stored text to accept an optional `category`
-- that must be a value of the list (a disabled value stays valid on a line that already has it). The function fails loudly when its text is not found.
-- No grant, permission or threshold change beyond read access of the definer to the list values.
INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('BudgetCategory', 'Budget category', 'فئة الميزانية', false, 'pending', false, 'Categories of budget lines (budget topic). Add, edit or disable values in Settings, Lists.')
ON CONFLICT (code) DO NOTHING;
INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('BudgetCategory', 'Labor', 'Labor', 'العمالة', 10), ('BudgetCategory', 'Materials', 'Materials', 'المواد', 20),
  ('BudgetCategory', 'Equipment', 'Equipment', 'المعدات', 30), ('BudgetCategory', 'Services', 'Services', 'الخدمات', 40)
ON CONFLICT (catalogue_code, code) DO NOTHING;

GRANT SELECT ON list_values TO pmis_definer;

DO $$
DECLARE def text;
  k_old text := '''planned'', ''note'')) > 0 THEN';
  k_new text := '''planned'', ''note'', ''category'')) > 0 THEN';
  b_old text := 'clean_lines := clean_lines || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(''scope'', sc, ''ref'', rf, ''planned'', pl, ''note'', nt)));';
  b_new text := 'clean_lines := clean_lines || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(''scope'', sc, ''ref'', rf, ''planned'', pl, ''note'', nt, ''category'', nullif(btrim(coalesce(ln ->> ''category'', '''')), ''''))));';
  chk text := E'IF nullif(btrim(coalesce(ln ->> ''category'', '''')), '''') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.list_values v WHERE v.catalogue_code = ''BudgetCategory'' AND v.code = btrim(ln ->> ''category'')) THEN\n'
    || E'      PERFORM public.wf_err(''validation_failed'', jsonb_build_object(''errors'', public.reg_err_item(''/budgets/lines/'' || i || ''/category'', ''invalid'', ''A value of the Budget category list.'')));\n'
    || E'    END IF;\n    ';
BEGIN
  def := pg_get_functiondef('public.admin_set_finance_budgets(jsonb, text, integer)'::regprocedure);
  IF position('''category''' IN def) = 0 THEN
    IF position(k_old IN def) = 0 OR position(b_old IN def) = 0 THEN RAISE EXCEPTION 'admin_set_finance_budgets: the anchors were not found'; END IF;
    def := replace(def, k_old, k_new);
    def := replace(def, b_old, chk || b_new);
    EXECUTE def;
  END IF;
END $$;
