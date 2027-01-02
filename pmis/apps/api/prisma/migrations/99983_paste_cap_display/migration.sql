-- E4 (rebuilt from #1993 on the merged table engine): the most cells one paste or fill-down may write at once is one more Display option, `pastemax`, on
-- the same framework as `rangeedit` (0832) and `select_all_max` (0852): the organization default is Settings > Display (setting `table.display`, audited
-- with a reason and If-Match, System Admin or all-regions admin.settings delegate). Additive: no table, no new function, no grant, no permission change.
-- Both functions are changed in place and idempotently; the key is optional in the PUT body, so an older client keeps working and the missing key reads as
-- the seed (500). The value is a whole number from 10 to 5000. 99983 sorts after 0852/9639 and before 99984 and the 9998 definer patch in lexicographic
-- order, and defines no function, table or policy of its own, so those sweeps stay final. 99985 and 99990 are other carriers' numbers and are untouched.

DO $$
DECLARE def text; a text; b text;
BEGIN
  def := pg_get_functiondef('public.table_display_seed()'::regprocedure);
  IF position('pastemax' IN def) = 0 THEN
    IF position('"select_all_max": 2000}' IN def) > 0 THEN a := '"select_all_max": 2000}'; b := '"select_all_max": 2000, "pastemax": 500}';
    ELSIF position('"rangeedit": true}' IN def) > 0 THEN a := '"rangeedit": true}'; b := '"rangeedit": true, "pastemax": 500}';
    ELSE RAISE EXCEPTION 'table_display_seed: the seed anchors (0832, 0852) were not found'; END IF;
    def := replace(def, a, b);
    EXECUTE def;
  END IF;
END $$;

DO $$
DECLARE def text;
  a1 text := '''groupbar'', ''rangeedit'') THEN';
  a1b text := '''groupbar'', ''rangeedit'', ''select_all_max'') THEN';
  a1c text;
  a2 text := ' IF d ? ''rangeedit'' AND jsonb_typeof(d -> ''rangeedit'') IS DISTINCT FROM ''boolean'' THEN errs := errs || public.reg_err_item(''/defaults/rangeedit'', ''invalid'', ''true or false.''); END IF;';
BEGIN
  def := pg_get_functiondef('public.admin_set_table_display(jsonb,text,integer)'::regprocedure);
  IF position('pastemax' IN def) = 0 THEN
    a1c := CASE WHEN position(a1b IN def) > 0 THEN a1b ELSE a1 END;
    IF position(a1c IN def) = 0 OR position(a2 IN def) = 0 THEN RAISE EXCEPTION 'admin_set_table_display: the rangeedit anchors (0832, 0852) were not found'; END IF;
    def := replace(def, a1c, replace(a1c, ') THEN', ', ''pastemax'') THEN'));
    def := replace(def, a2, a2 || ' IF d ? ''pastemax'' AND (jsonb_typeof(d -> ''pastemax'') IS DISTINCT FROM ''number'' OR (d ->> ''pastemax'') !~ ''^[0-9]+$'' OR (d ->> ''pastemax'')::numeric < 10 OR (d ->> ''pastemax'')::numeric > 5000) THEN errs := errs || public.reg_err_item(''/defaults/pastemax'', ''invalid'', ''a whole number from 10 to 5000.''); END IF;');
    EXECUTE def;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('paste_cap_display_applied', 'workflow', NULL,
        jsonb_build_object('table_display_key', 'pastemax', 'default', 500, 'min', 10, 'max', 5000),
        'Paste and fill-down cell cap, a Display option (migration 99983).');
