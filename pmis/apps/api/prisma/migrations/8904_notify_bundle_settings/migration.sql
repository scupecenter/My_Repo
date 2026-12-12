-- 8904_notify_bundle_settings (contract 0.15.8904, GAP2-04 notification gaps): the bell can fold repeated notices of the same kind about the same record into one row with a count.
-- ui.features (the guarded setting, Settings > Screens > Interface) gains one section:
--   notify_bundle {enabled, min_count, window_hours, mark_all_on_open}
--   enabled (false: nothing changes until an admin turns it on), min_count 2..20 (3: fewer notices are not folded), window_hours 1..168 (24: only notices this close together are folded),
--   mark_all_on_open (true: opening the row reads every notice in it).
-- ui_features_seed() and ui_features_validate(jsonb) are patched IN PLACE and idempotently (never rebuilt from an old base). No table, no grant, no permission key.
-- Mirror: apps/api/prisma/migrations/8904_notify_bundle_settings/migration.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  seed_marker text := '"panel": {';
  seed_add text := '"notify_bundle": {"enabled": false, "min_count": 3, "window_hours": 24, "mark_all_on_open": true}, ';
  list_marker text := ''') THEN errs := errs || public.reg_err_item(''/sections/'' || k, ''unknown_key'', ''Unknown section.'')';
  list_add text := ''', ''notify_bundle'') THEN errs := errs || public.reg_err_item(''/sections/'' || k, ''unknown_key'', ''Unknown section.'')';
  block_marker text := '  s := p_sections -> ''panel'';';
  block_add text := $blk$  s := p_sections -> 'notify_bundle';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/notify_bundle', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('enabled', 'min_count', 'window_hours', 'mark_all_on_open') THEN errs := errs || public.reg_err_item('/sections/notify_bundle/' || kk, 'unknown_key', 'Unknown key.'); END IF;
      END LOOP;
      IF s -> 'enabled' IS NOT NULL AND jsonb_typeof(s -> 'enabled') IS DISTINCT FROM 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/notify_bundle/enabled', 'invalid', 'A boolean.');
      END IF;
      IF s -> 'mark_all_on_open' IS NOT NULL AND jsonb_typeof(s -> 'mark_all_on_open') IS DISTINCT FROM 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/notify_bundle/mark_all_on_open', 'invalid', 'A boolean.');
      END IF;
      IF s -> 'min_count' IS NOT NULL AND (jsonb_typeof(s -> 'min_count') IS DISTINCT FROM 'number' OR CASE WHEN (s ->> 'min_count') ~ '^[0-9]{1,2}$' THEN (s ->> 'min_count')::int NOT BETWEEN 2 AND 20 ELSE true END) THEN
        errs := errs || public.reg_err_item('/sections/notify_bundle/min_count', 'out_of_range', 'A whole number from 2 to 20.');
      END IF;
      IF s -> 'window_hours' IS NOT NULL AND (jsonb_typeof(s -> 'window_hours') IS DISTINCT FROM 'number' OR CASE WHEN (s ->> 'window_hours') ~ '^[0-9]{1,3}$' THEN (s ->> 'window_hours')::int NOT BETWEEN 1 AND 168 ELSE true END) THEN
        errs := errs || public.reg_err_item('/sections/notify_bundle/window_hours', 'out_of_range', 'A whole number from 1 to 168.');
      END IF;
    END IF;
  END IF;

$blk$;
  n int;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"notify_bundle"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no panel section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add || seed_marker);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/notify_bundle' IN def) = 0 THEN
    n := (length(def) - length(replace(def, list_marker, ''))) / length(list_marker);
    IF n <> 1 THEN RAISE EXCEPTION 'ui_features_validate(): the section list tail was found % times', n; END IF;
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no panel block to patch'; END IF;
    EXECUTE replace(replace(def, list_marker, list_add), block_marker, block_add || block_marker);
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ui_features_seed()', 'ui_features_validate(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
END $$;
