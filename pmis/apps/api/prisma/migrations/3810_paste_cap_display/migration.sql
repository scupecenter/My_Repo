-- E4 (R3-4): the most cells one paste or fill-down may write at once (was a fixed 500 in the web code) is one more Display option, `pastemax`, on the same
-- framework as `rangeedit`: the organization default is Settings > Screens > Tables (setting `table.display`, audited with a reason and If-Match). Additive:
-- no table, no new function, no grant, no permission change. Both functions are changed in place and idempotently; the key is optional in the PUT body, so
-- an older client keeps working and the missing key reads as the seed (500). The value is a whole number from 10 to 5000.

CREATE OR REPLACE FUNCTION table_display_seed() RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT '{"size": "md", "align": "start", "density": "comfortable", "wrap": false, "zebra": true, "groupbar": true, "rangeedit": true, "pastemax": 500}'::jsonb
$$;

DO $$
DECLARE def text;
  a1 text := '''groupbar'', ''rangeedit'') THEN';
  a2 text := ' IF d ? ''rangeedit'' AND jsonb_typeof(d -> ''rangeedit'') IS DISTINCT FROM ''boolean'' THEN errs := errs || public.reg_err_item(''/defaults/rangeedit'', ''invalid'', ''true or false.''); END IF;';
BEGIN
  def := pg_get_functiondef('public.admin_set_table_display(jsonb,text,integer)'::regprocedure);
  IF position('pastemax' IN def) = 0 THEN
    IF position(a1 IN def) = 0 OR position(a2 IN def) = 0 THEN RAISE EXCEPTION 'admin_set_table_display: the rangeedit anchors (0832) were not found'; END IF;
    def := replace(def, a1, '''groupbar'', ''rangeedit'', ''pastemax'') THEN');
    def := replace(def, a2, a2 || ' IF d ? ''pastemax'' AND (jsonb_typeof(d -> ''pastemax'') IS DISTINCT FROM ''number'' OR (d ->> ''pastemax'')::numeric <> trunc((d ->> ''pastemax'')::numeric) OR (d ->> ''pastemax'')::numeric NOT BETWEEN 10 AND 5000) THEN errs := errs || public.reg_err_item(''/defaults/pastemax'', ''invalid'', ''a whole number from 10 to 5000.''); END IF;');
    EXECUTE def;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('paste_cap_display_applied', 'workflow', NULL,
        jsonb_build_object('table_display_key', 'pastemax', 'default', 500, 'min', 10, 'max', 5000),
        'Paste and fill-down cell cap, a Display option (migration 3810).');
