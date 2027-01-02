-- 202701021645_loading_controls (work item LP2, contract 0.15.2040): finer controls for the loading polish of Settings > Screens > Interface.
-- ui.features section loading {enabled, level} (migration 1940) gains four optional keys:
--   count_up (boolean, default true)   the count-up of totals on the first load
--   skeleton (boolean, default true)   skeleton blocks while data arrives (off: the plain loading line)
--   charts   (boolean, default true)   the chart entrance and slide animation
--   count_up_ms (integer 100..2000, default 600)   the length of the count-up at level full (level subtle uses half of it)
-- The master switch enabled still turns all three off; the reduced-motion choice always wins.
-- Extends the validator and the seed of the existing setting only, patched IN PLACE and idempotently. No table, role, permission key or grant.
-- Mirror: apps/api/prisma/migrations/202701021645_loading_controls/migration.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  seed_old text := '"loading": {"enabled": true, "level": "full"}';
  seed_new text := '"loading": {"enabled": true, "level": "full", "count_up": true, "skeleton": true, "charts": true, "count_up_ms": 600}';
  keys_old text := 'IF kk NOT IN (''enabled'', ''level'') THEN';
  keys_new text := 'IF kk NOT IN (''enabled'', ''level'', ''count_up'', ''skeleton'', ''charts'', ''count_up_ms'') THEN';
  level_marker text := E'errs := errs || public.reg_err_item(''/sections/loading/level'', ''invalid'', ''One of: full, subtle.'');\n      END IF;\n';
  level_add text := $blk$      IF s -> 'count_up' IS NOT NULL AND jsonb_typeof(s -> 'count_up') IS DISTINCT FROM 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/loading/count_up', 'invalid', 'A boolean.');
      END IF;
      IF s -> 'skeleton' IS NOT NULL AND jsonb_typeof(s -> 'skeleton') IS DISTINCT FROM 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/loading/skeleton', 'invalid', 'A boolean.');
      END IF;
      IF s -> 'charts' IS NOT NULL AND jsonb_typeof(s -> 'charts') IS DISTINCT FROM 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/loading/charts', 'invalid', 'A boolean.');
      END IF;
      IF s -> 'count_up_ms' IS NOT NULL AND (jsonb_typeof(s -> 'count_up_ms') IS DISTINCT FROM 'number' OR (s ->> 'count_up_ms')::numeric <> trunc((s ->> 'count_up_ms')::numeric) OR (s ->> 'count_up_ms')::numeric < 100 OR (s ->> 'count_up_ms')::numeric > 2000) THEN
        errs := errs || public.reg_err_item('/sections/loading/count_up_ms', 'invalid', 'A whole number from 100 to 2000.');
      END IF;
$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"count_up_ms"' IN def) = 0 THEN
    IF position(seed_old IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no loading section to patch (migration 1940 first)'; END IF;
    EXECUTE replace(def, seed_old, seed_new);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/loading/count_up_ms' IN def) = 0 THEN
    IF position(keys_old IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no loading key list to patch (migration 1940 first)'; END IF;
    IF position(level_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no loading level check to patch'; END IF;
    EXECUTE replace(replace(def, keys_old, keys_new), level_marker, level_marker || level_add);
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ui_features_seed()', 'ui_features_validate(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
  END LOOP;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('loading_controls_applied', 'workflow', NULL,
        jsonb_build_object('ui_features', 'keys count_up, skeleton, charts, count_up_ms added to section loading'),
        'Separate switches for the count-up, the skeleton and the chart animation, and the count-up length, as set in Settings (migration 2040, LP2, contract 0.15.2040).');
