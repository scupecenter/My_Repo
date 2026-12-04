-- DAY1-32 (0.15.7100): how many fields a gallery card lists under its title is one more Display option, `gcount` (1 to 6, default 3 as before), on the same
-- framework as text size, alignment, wrap, zebra rows, the group summary and range editing: the organization default is Settings > Screens > Tables (setting
-- `table.display`, audited), the person's own choice is per screen in the Layout panel. Additive: no table, no new function, no permission change. Both
-- functions are changed in place and idempotently; the key is optional in the PUT body, so an older client that sends the old keys keeps working and the
-- missing key reads as the seed (3).

CREATE OR REPLACE FUNCTION table_display_seed() RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT '{"size": "md", "align": "start", "density": "comfortable", "wrap": false, "zebra": true, "groupbar": true, "rangeedit": true, "gcount": 3}'::jsonb
$$;

DO $$
DECLARE def text; a1 text := '''groupbar'', ''rangeedit'') THEN';
  a2 text := ' IF d ? ''rangeedit'' AND jsonb_typeof(d -> ''rangeedit'') IS DISTINCT FROM ''boolean'' THEN errs := errs || public.reg_err_item(''/defaults/rangeedit'', ''invalid'', ''true or false.''); END IF;';
BEGIN
  def := pg_get_functiondef('public.admin_set_table_display(jsonb,text,integer)'::regprocedure);
  IF position('gcount' IN def) = 0 THEN
    IF position(a1 IN def) = 0 OR position(a2 IN def) = 0 THEN RAISE EXCEPTION 'admin_set_table_display: the rangeedit anchors (0832) were not found'; END IF;
    def := replace(def, a1, '''groupbar'', ''rangeedit'', ''gcount'') THEN');
    def := replace(def, a2, a2 || ' IF d ? ''gcount'' AND (jsonb_typeof(d -> ''gcount'') IS DISTINCT FROM ''number'' OR (d ->> ''gcount'') !~ ''^[1-6]$'') THEN errs := errs || public.reg_err_item(''/defaults/gcount'', ''invalid'', ''A whole number from 1 to 6.''); END IF;');
    EXECUTE def;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('gallery_card_fields_applied', 'workflow', NULL,
        jsonb_build_object('table_display_key', 'gcount', 'default', 3),
        'Fields on a gallery card, a Display option (migration 7100, contract 0.15.7100).');
