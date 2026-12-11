-- 10400_grid_menus_fill_keys (contract 0.15.10400, C3-2 fill family): extends the
-- grid_menus section of ui.features with the three fill/cut keys, on top of the
-- G3-1 grid editing core (migration 10010, PR #3938), which this PR stacks on.
-- The core itself (audit_log.bulk_action_id, reg_audit / log_audit_read patches,
-- the grid_menus section with totals + paste_max_cells) is NOT repeated here.
--
--   grid_menus gains: fill_pattern ('copy' | 'series', default 'series' — what a
--   drag fill does), clear_number ('null' | 'zero', default 'null' — a cut never
--   fabricates a zero unless the org chose it) and clear_text ('empty' | 'null',
--   default 'empty'). The seed default and the validator are patched IN PLACE
--   (8905 pattern), exactly as 10010 patched them: the seed JSON literal grows
--   the three keys, the validator's key list grows them, and the three value
--   checks are appended after the paste_max_cells check.
-- Mirror: apps/api/prisma/migrations/10400_grid_menus_fill_keys/migration.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  seed_old text := '"grid_menus": {"totals": true, "paste_max_cells": 5000}';
  seed_new text := '"grid_menus": {"totals": true, "paste_max_cells": 5000, "fill_pattern": "series", "clear_number": "null", "clear_text": "empty"}';
  keys_old text := $blk$        IF kk NOT IN ('totals', 'paste_max_cells') THEN errs := errs || public.reg_err_item('/sections/grid_menus/' || kk, 'unknown_key', 'Unknown key.'); END IF;$blk$;
  keys_new text := $blk$        IF kk NOT IN ('totals', 'paste_max_cells', 'fill_pattern', 'clear_number', 'clear_text') THEN errs := errs || public.reg_err_item('/sections/grid_menus/' || kk, 'unknown_key', 'Unknown key.'); END IF;$blk$;
  paste_anchor text := $blk$      IF s -> 'paste_max_cells' IS NOT NULL AND (jsonb_typeof(s -> 'paste_max_cells') IS DISTINCT FROM 'number' OR CASE WHEN (s ->> 'paste_max_cells') ~ '^[0-9]{3,6}$' THEN (s ->> 'paste_max_cells')::int NOT BETWEEN 100 AND 100000 ELSE true END) THEN
        errs := errs || public.reg_err_item('/sections/grid_menus/paste_max_cells', 'out_of_range', 'A whole number from 100 to 100000.');
      END IF;$blk$;
  fill_blocks text := $blk$      IF s -> 'fill_pattern' IS NOT NULL AND (s ->> 'fill_pattern') NOT IN ('copy', 'series') THEN
        errs := errs || public.reg_err_item('/sections/grid_menus/fill_pattern', 'invalid', 'copy or series.');
      END IF;
      IF s -> 'clear_number' IS NOT NULL AND (s ->> 'clear_number') NOT IN ('null', 'zero') THEN
        errs := errs || public.reg_err_item('/sections/grid_menus/clear_number', 'invalid', 'null or zero.');
      END IF;
      IF s -> 'clear_text' IS NOT NULL AND (s ->> 'clear_text') NOT IN ('empty', 'null') THEN
        errs := errs || public.reg_err_item('/sections/grid_menus/clear_text', 'invalid', 'empty or null.');
      END IF;$blk$;
BEGIN
  -- Seed: grow the grid_menus default with the three fill keys.
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('fill_pattern' IN def) = 0 THEN
    IF position(seed_old IN def) = 0 THEN
      RAISE EXCEPTION 'ui_features_seed() has no two-key grid_menus default to extend (apply migration 10010 first)';
    END IF;
    EXECUTE replace(def, seed_old, seed_new);
  END IF;

  -- Validator: allow the three keys and check their values.
  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('fill_pattern' IN def) = 0 THEN
    IF position('/sections/grid_menus' IN def) = 0 THEN
      RAISE EXCEPTION 'ui_features_validate() has no grid_menus section (apply migration 10010 first)';
    END IF;
    IF position(keys_old IN def) = 0 THEN
      RAISE EXCEPTION 'ui_features_validate() has no two-key grid_menus key list to extend';
    END IF;
    IF position(paste_anchor IN def) = 0 THEN
      RAISE EXCEPTION 'ui_features_validate() has no paste_max_cells check to extend';
    END IF;
    EXECUTE replace(replace(def, keys_old, keys_new), paste_anchor, paste_anchor || chr(10) || fill_blocks);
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
VALUES ('grid_menus_fill_keys_applied', 'workflow', NULL,
        jsonb_build_object('grid_menus_fill_keys', 'ui.features grid_menus gains fill_pattern, clear_number, clear_text (C3-2)'),
        'Grid menus fill keys (migration 10400, contract 0.15.10400).');
