-- 8905_contractor_watch_settings (contract 0.15.8905, GAP2-07 contractors): the Contractors reports gain a watchlist that joins each company's document compliance, score and late tasks.
-- ui.features (the guarded setting, Settings > Screens > Interface) gains one section:
--   contractor_watch {enabled, include_expiring, include_missing, min_score, min_late_tasks, show_ok}
--   enabled (true), include_expiring (true), include_missing (true), min_score 0..100 (60: a score below it puts the company on the list), min_late_tasks 0..1000 (3: 0 = off),
--   show_ok (false: companies with no flag are hidden).
-- ui_features_seed() and ui_features_validate(jsonb) are patched IN PLACE and idempotently (never rebuilt from an old base). No table, no grant, no permission key.
-- Mirror: apps/api/prisma/migrations/8905_contractor_watch_settings/migration.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  seed_marker text := '"panel": {';
  seed_add text := '"contractor_watch": {"enabled": true, "include_expiring": true, "include_missing": true, "min_score": 60, "min_late_tasks": 3, "show_ok": false}, ';
  list_marker text := ''') THEN errs := errs || public.reg_err_item(''/sections/'' || k, ''unknown_key'', ''Unknown section.'')';
  list_add text := ''', ''contractor_watch'') THEN errs := errs || public.reg_err_item(''/sections/'' || k, ''unknown_key'', ''Unknown section.'')';
  block_marker text := '  s := p_sections -> ''panel'';';
  block_add text := $blk$  s := p_sections -> 'contractor_watch';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/contractor_watch', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('enabled', 'include_expiring', 'include_missing', 'min_score', 'min_late_tasks', 'show_ok') THEN errs := errs || public.reg_err_item('/sections/contractor_watch/' || kk, 'unknown_key', 'Unknown key.'); END IF;
      END LOOP;
      FOREACH kk IN ARRAY ARRAY['enabled', 'include_expiring', 'include_missing', 'show_ok'] LOOP
        IF s -> kk IS NOT NULL AND jsonb_typeof(s -> kk) IS DISTINCT FROM 'boolean' THEN
          errs := errs || public.reg_err_item('/sections/contractor_watch/' || kk, 'invalid', 'A boolean.');
        END IF;
      END LOOP;
      IF s -> 'min_score' IS NOT NULL AND (jsonb_typeof(s -> 'min_score') IS DISTINCT FROM 'number' OR CASE WHEN (s ->> 'min_score') ~ '^[0-9]{1,3}$' THEN (s ->> 'min_score')::int NOT BETWEEN 0 AND 100 ELSE true END) THEN
        errs := errs || public.reg_err_item('/sections/contractor_watch/min_score', 'out_of_range', 'A whole number from 0 to 100.');
      END IF;
      IF s -> 'min_late_tasks' IS NOT NULL AND (jsonb_typeof(s -> 'min_late_tasks') IS DISTINCT FROM 'number' OR CASE WHEN (s ->> 'min_late_tasks') ~ '^[0-9]{1,4}$' THEN (s ->> 'min_late_tasks')::int NOT BETWEEN 0 AND 1000 ELSE true END) THEN
        errs := errs || public.reg_err_item('/sections/contractor_watch/min_late_tasks', 'out_of_range', 'A whole number from 0 to 1000.');
      END IF;
    END IF;
  END IF;

$blk$;
  n int;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"contractor_watch"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no panel section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add || seed_marker);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/contractor_watch' IN def) = 0 THEN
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
