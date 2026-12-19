-- Filter Only (Ahmed, 2026-12-19): one click isolates a single value in a filter value list, like Google Sheets' Only.
-- Its activation switch `filteronly` is one more Display option on the same framework as text size, alignment, wrap,
-- zebra rows, the group summary and range edit: the organization default is Settings > Display (setting
-- `table.display`, audited, seed on). Additive: no table, no new function, no permission change. Both functions are
-- changed in place and idempotently; the key is optional in the PUT body, so an older client keeps working and the
-- missing key reads as the seed (on).

CREATE OR REPLACE FUNCTION table_display_seed() RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT '{"size": "md", "align": "start", "density": "comfortable", "wrap": false, "zebra": true, "groupbar": true, "rangeedit": true, "select_all_max": 2000, "filteronly": true}'::jsonb
$$;

DO $$
DECLARE def text; a1 text := '''zebra'', ''groupbar'', ''rangeedit'', ''select_all_max'') THEN';
  a2 text := ' IF d ? ''rangeedit'' AND jsonb_typeof(d -> ''rangeedit'') IS DISTINCT FROM ''boolean'' THEN errs := errs || public.reg_err_item(''/defaults/rangeedit'', ''invalid'', ''true or false.''); END IF;';
BEGIN
  def := pg_get_functiondef('public.admin_set_table_display(jsonb,text,integer)'::regprocedure);
  IF position('filteronly' IN def) = 0 THEN
    IF position(a1 IN def) = 0 OR position(a2 IN def) = 0 THEN RAISE EXCEPTION 'admin_set_table_display: the select_all_max anchors (0852) were not found'; END IF;
    def := replace(def, a1, '''zebra'', ''groupbar'', ''rangeedit'', ''select_all_max'', ''filteronly'') THEN');
    def := replace(def, a2, a2 || ' IF d ? ''filteronly'' AND jsonb_typeof(d -> ''filteronly'') IS DISTINCT FROM ''boolean'' THEN errs := errs || public.reg_err_item(''/defaults/filteronly'', ''invalid'', ''true or false.''); END IF;');
    EXECUTE def;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('filter_only_display_applied', 'workflow', NULL,
        jsonb_build_object('table_display_key', 'filteronly', 'default', true),
        'Filter Only one-click value isolation, a Display option (migration 12318).');
