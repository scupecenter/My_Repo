-- 0925_print_options: print and save as PDF of any register record or list view (review backlog E15). One additive change: the new section "print" of the guarded
--   setting ui.features (Settings > Screens > Interface), with the keys
--     orientation_views    'landscape' or 'portrait' (a list view on paper, default landscape)
--     orientation_records  'portrait' or 'landscape' (one record on paper, default portrait)
--     show_printed_by      boolean (the "printed by, when" line in the page head, default true)
--     footer_note_en, footer_note_ar  text up to 200 characters (a line in the page foot, default empty)
--   The browser print dialog builds the file (Save as PDF is in it); nothing is stored or sent. A stored value without the section takes the seed, so nothing is
--   backfilled. No table, no permission change. The stored text of ui_features_seed() and ui_features_validate() is patched IN PLACE and idempotently (never
--   rebuilt from an old base), so every section added by other migrations stays.
-- Mirror: apps/api/prisma/migrations/0925_print_options/migration.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  seed_marker text := '"unsaved_guard": {';
  seed_add text := '"print": {"orientation_views": "landscape", "orientation_records": "portrait", "show_printed_by": true, "footer_note_en": "", "footer_note_ar": ""}, "unsaved_guard": {';
  list_marker text := '''unsaved_guard'', ''finance_hub'')';
  list_add text := '''unsaved_guard'', ''print'', ''finance_hub'')'; -- print goes BEFORE finance_hub so the list tail stays ''finance_hub'') THEN ... (8903_cpm_settings patches that tail)
  block_marker text := E'  RETURN errs;\nEND';
  block_add text := $blk$  s := p_sections -> 'print';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/print', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('orientation_views', 'orientation_records', 'show_printed_by', 'footer_note_en', 'footer_note_ar') THEN
          errs := errs || public.reg_err_item('/sections/print/' || kk, 'unknown_key', 'Unknown key.'); END IF;
      END LOOP;
      FOREACH kk IN ARRAY ARRAY['orientation_views', 'orientation_records'] LOOP
        IF (s -> kk) IS NOT NULL AND (jsonb_typeof(s -> kk) <> 'string' OR (s ->> kk) NOT IN ('landscape', 'portrait')) THEN
          errs := errs || public.reg_err_item('/sections/print/' || kk, 'invalid', 'landscape or portrait.'); END IF;
      END LOOP;
      IF (s -> 'show_printed_by') IS NOT NULL AND jsonb_typeof(s -> 'show_printed_by') <> 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/print/show_printed_by', 'invalid', 'true or false.'); END IF;
      FOREACH kk IN ARRAY ARRAY['footer_note_en', 'footer_note_ar'] LOOP
        IF (s -> kk) IS NOT NULL AND (jsonb_typeof(s -> kk) <> 'string' OR char_length(s ->> kk) > 200) THEN
          errs := errs || public.reg_err_item('/sections/print/' || kk, 'invalid', 'Text of at most 200 characters.'); END IF;
      END LOOP;
    END IF;
  END IF;
$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"orientation_views"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no unsaved_guard section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('orientation_views' IN def) = 0 THEN
    IF position(list_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no section list to patch'; END IF;
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no closing RETURN to patch'; END IF;
    EXECUTE replace(replace(def, list_marker, list_add), block_marker, block_add || block_marker);
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('print_options_applied', 'workflow', NULL,
        jsonb_build_object('ui_features', 'section print added to ui.features', 'orientation_views', 'landscape', 'orientation_records', 'portrait', 'show_printed_by', true),
        'Print and save as PDF of any record or view (migration 0925).');

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ui_features_seed()', 'ui_features_validate(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
END $$;
