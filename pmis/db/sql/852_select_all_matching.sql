-- N-059 (contract 0.15.852): "Select all N matching rows" on the register tables. The most rows that one select-all may take is one more Display default,
-- `select_all_max`, on the same framework as text size, wrap, zebra rows and the group summary: the organization default is Settings > Screens > Tables
-- (setting `table.display`, audited). Additive: no table, no new function, no permission change. Both functions are changed in place and idempotently
-- from their stored text; the key is optional in the PUT body (an older client keeps working and a missing key reads as the seed, 2000), a whole number
-- from 100 to 5000.
-- Mirror: db/sql/852_select_all_matching.sql (kept identical to prisma/migrations/0852_select_all_matching/migration.sql).

DO $$
DECLARE def text; a1 text := '"rangeedit": true}'; b1 text := '"rangeedit": true, "select_all_max": 2000}';
BEGIN
  def := pg_get_functiondef('public.table_display_seed()'::regprocedure);
  IF position('select_all_max' IN def) = 0 THEN
    IF position(a1 IN def) = 0 THEN RAISE EXCEPTION 'table_display_seed: the rangeedit anchor (0832) was not found'; END IF;
    def := replace(def, a1, b1);
    EXECUTE def;
  END IF;
END $$;

DO $$
DECLARE def text;
  a1 text := '''zebra'', ''groupbar'', ''rangeedit'') THEN';
  a2 text := 'IF d ? ''groupbar'' AND jsonb_typeof(d -> ''groupbar'') IS DISTINCT FROM ''boolean'' THEN errs := errs || public.reg_err_item(''/defaults/groupbar'', ''invalid'', ''true or false.''); END IF;';
BEGIN
  def := pg_get_functiondef('public.admin_set_table_display(jsonb,text,integer)'::regprocedure);
  IF position('select_all_max' IN def) = 0 THEN
    IF position(a1 IN def) = 0 OR position(a2 IN def) = 0 THEN RAISE EXCEPTION 'admin_set_table_display: the rangeedit anchors (0832) were not found'; END IF;
    def := replace(def, a1, '''zebra'', ''groupbar'', ''rangeedit'', ''select_all_max'') THEN');
    def := replace(def, a2, a2 || ' IF d ? ''select_all_max'' AND (jsonb_typeof(d -> ''select_all_max'') IS DISTINCT FROM ''number'' OR (d ->> ''select_all_max'') !~ ''^[0-9]+$'' OR (d ->> ''select_all_max'')::numeric < 100 OR (d ->> ''select_all_max'')::numeric > 5000) THEN errs := errs || public.reg_err_item(''/defaults/select_all_max'', ''invalid'', ''A whole number from 100 to 5000.''); END IF;');
    EXECUTE def;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('select_all_matching_applied', 'workflow', NULL,
        jsonb_build_object('table_display_key', 'select_all_max', 'default', 2000),
        'Select all matching rows on register tables, a Display default (migration 0852, contract 0.15.852).');
