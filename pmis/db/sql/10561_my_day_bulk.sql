-- 10561_my_day_bulk (C5-14): bulk actions from inside the "My Day" page.
-- ui.features gains one key in the my_day section (patched in place, idempotently):
--   bulk_max_items (integer 1-200, default 50) — the most items one bulk call may carry.
-- The patch accepts the my_day section with or without the C5-13 keys (meetings_box,
-- meetings_limit), so this migration merges before or after C5-13.
-- The bulk endpoint itself (POST /me/day/bulk) needs no table: it reuses the existing
-- notification rows and writes one audit row per call (my_day_bulk). Mirror:
-- db/sql/10561_my_day_bulk.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $outer$
DECLARE
  def text;
  seed_new text := '"my_day": {"enabled": true, "change_days": 3, "meetings_box": true, "meetings_limit": 8, "bulk_max_items": 50}';
  seed_old text := '"my_day": {"enabled": true, "change_days": 3, "bulk_max_items": 50}';
  seed_new_marker text := '"my_day": {"enabled": true, "change_days": 3, "meetings_box": true, "meetings_limit": 8}';
  seed_old_marker text := '"my_day": {"enabled": true, "change_days": 3}';
  key_new_marker text := 'IF kk NOT IN (''enabled'', ''change_days'', ''meetings_box'', ''meetings_limit'') THEN';
  key_new_add text := 'IF kk NOT IN (''enabled'', ''change_days'', ''meetings_box'', ''meetings_limit'', ''bulk_max_items'') THEN';
  key_old_marker text := 'IF kk NOT IN (''enabled'', ''change_days'') THEN';
  key_old_add text := 'IF kk NOT IN (''enabled'', ''change_days'', ''bulk_max_items'') THEN';
  val_new_marker text := 'errs := errs || public.reg_err_item(''/sections/my_day/meetings_limit'', ''out_of_range'', ''From 1 to 24.'');';
  val_old_marker text := 'errs := errs || public.reg_err_item(''/sections/my_day/change_days'', ''out_of_range'', ''From 1 to 30 days.'');';
  val_add text := $blk$
      IF s -> 'bulk_max_items' IS NOT NULL THEN
        IF jsonb_typeof(s -> 'bulk_max_items') IS DISTINCT FROM 'number' OR (s ->> 'bulk_max_items') !~ '^[0-9]+$' THEN
          errs := errs || public.reg_err_item('/sections/my_day/bulk_max_items', 'invalid', 'A whole number from 1 to 200.');
        ELSIF (s ->> 'bulk_max_items')::integer < 1 OR (s ->> 'bulk_max_items')::integer > 200 THEN
          errs := errs || public.reg_err_item('/sections/my_day/bulk_max_items', 'out_of_range', 'From 1 to 200.');
        END IF;
      END IF;
$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('bulk_max_items' IN def) = 0 THEN
    IF position(seed_new_marker IN def) > 0 THEN
      EXECUTE replace(def, seed_new_marker, seed_new);
    ELSIF position(seed_old_marker IN def) > 0 THEN
      EXECUTE replace(def, seed_old_marker, seed_old);
    ELSE RAISE EXCEPTION 'ui_features_seed() has no my_day section to patch'; END IF;
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('bulk_max_items' IN def) = 0 THEN
    IF position(key_new_marker IN def) > 0 THEN
      IF position(val_new_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no my_day meetings_limit check to patch'; END IF;
      EXECUTE replace(replace(def, key_new_marker, key_new_add), val_new_marker, val_new_marker || val_add);
    ELSIF position(key_old_marker IN def) > 0 THEN
      IF position(val_old_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no my_day change_days check to patch'; END IF;
      EXECUTE replace(replace(def, key_old_marker, key_old_add), val_old_marker, val_old_marker || val_add);
    ELSE RAISE EXCEPTION 'ui_features_validate() has no my_day key list to patch'; END IF;
  END IF;
END $outer$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ui_features_seed()', 'ui_features_validate(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
END $$;

-- audit line for the migration itself (the same table the audited writes use)
INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('my_day_bulk_applied', 'workflow', NULL,
        jsonb_build_object('ui_features', 'section my_day gains bulk_max_items'),
        'Bulk actions from inside the My Day page (migration 10561, C5-14, contract 0.15.10561).');
