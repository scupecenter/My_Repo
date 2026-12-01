-- 1846_my_day_menu_blocks (R2-10 follow-ups): the My day page gets a side-menu entry and per-block switches.
--  1. nav_item_catalogue gains the key my_day (a saved menu layout is refused for a key the catalogue does not list). Additive.
--  2. The ui.features section my_day gains `blocks`: one boolean per block of the page (late, due_today, awaiting, mentions, followups, plan);
--     a missing block is on. Settings > Screens > Interface > My day.
-- ui_features_seed() and ui_features_validate(jsonb) are patched IN PLACE and idempotently (the 0850 way), so every other section stays.
-- No table, no permission change, nothing public. The page reads with the caller's own rights as before.
-- Mirror: db/sql/1846_my_day_menu_blocks.sql (kept identical to prisma/migrations/1846_my_day_menu_blocks/migration.sql).

SELECT set_config('app.region_ids', '*', true);

INSERT INTO nav_item_catalogue (key, default_group, ord, added_in) VALUES
  ('my_day', 'work', 1, '1846')
ON CONFLICT (key) DO NOTHING;

DO $$
DECLARE
  def text;
  seed_old text := '"my_day": {"enabled": true, "change_days": 3}';
  seed_new text := '"my_day": {"enabled": true, "change_days": 3, "blocks": {"late": true, "due_today": true, "awaiting": true, "mentions": true, "followups": true, "plan": true}}';
  keys_old text := 'IF kk NOT IN (''enabled'', ''change_days'') THEN';
  keys_new text := 'IF kk NOT IN (''enabled'', ''change_days'', ''blocks'') THEN';
  block_marker text := '      IF s -> ''change_days'' IS NOT NULL THEN';
  block_add text := $blk$      IF s -> 'blocks' IS NOT NULL THEN
        IF jsonb_typeof(s -> 'blocks') IS DISTINCT FROM 'object' THEN
          errs := errs || public.reg_err_item('/sections/my_day/blocks', 'invalid', 'An object.');
        ELSE
          FOR kk IN SELECT jsonb_object_keys(s -> 'blocks') LOOP
            IF kk NOT IN ('late', 'due_today', 'awaiting', 'mentions', 'followups', 'plan') THEN
              errs := errs || public.reg_err_item('/sections/my_day/blocks/' || kk, 'unknown_key', 'Unknown block.');
            ELSIF jsonb_typeof(s -> 'blocks' -> kk) IS DISTINCT FROM 'boolean' THEN
              errs := errs || public.reg_err_item('/sections/my_day/blocks/' || kk, 'invalid', 'A boolean.');
            END IF;
          END LOOP;
        END IF;
      END IF;
$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"blocks"' IN def) = 0 THEN
    IF position(seed_old IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no my_day section to patch'; END IF;
    EXECUTE replace(def, seed_old, seed_new);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/my_day/blocks' IN def) = 0 THEN
    IF position(keys_old IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no my_day key list to patch'; END IF;
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no my_day change_days check to patch'; END IF;
    EXECUTE replace(replace(def, keys_old, keys_new), block_marker, block_add || block_marker);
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

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('my_day_menu_blocks_applied', 'workflow', NULL,
        jsonb_build_object('nav_item_catalogue', 'my_day', 'ui_features', 'my_day.blocks added'),
        'The My day page has a side-menu entry and per-block switches in Settings (migration 1846, R2-10 follow-ups).');
