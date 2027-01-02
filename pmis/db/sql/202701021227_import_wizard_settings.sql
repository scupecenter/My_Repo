-- 202701021227_import_wizard_settings: FR-16, the smart import wizard. Three switches in the setting ui.features, section `import_wizard`, all off by default (design = Instinct as tech lead):
--   auto_map     the wizard proposes a source column for each template column (by name, alias, then likeness);
--   cleanup      the wizard proposes small fixes to cells (spaces, dates, numbers, yes/no);
--   match_lists  the wizard proposes the closest list value for a value that is not in the list.
-- Nothing is applied by the server: the wizard only returns proposals and a cleaned file in the template layout; the person uploads that file through the normal upload, so every rule runs again.
-- Patched in place and idempotently as in 1560 and 1076 (ui_features_seed and ui_features_validate). No table, no grant, no trigger.
-- Mirror: apps/api/prisma/migrations/202701021227_import_wizard_settings/migration.sql (byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  seed_marker text := '"field_pwa": {';
  seed_add text := '"import_wizard": {"auto_map": false, "cleanup": false, "match_lists": false}, ';
  list_marker text := '''field_pwa'', ';
  list_add text := '''field_pwa'', ''import_wizard'', ';
  block_marker text := '  s := p_sections -> ''field_pwa'';';
  block_add text := $blk$  s := p_sections -> 'import_wizard';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/import_wizard', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('auto_map', 'cleanup', 'match_lists') THEN
          errs := errs || public.reg_err_item('/sections/import_wizard/' || kk, 'unknown_key', 'Unknown key.');
        ELSIF jsonb_typeof(s -> kk) IS DISTINCT FROM 'boolean' THEN
          errs := errs || public.reg_err_item('/sections/import_wizard/' || kk, 'invalid', 'True or false.');
        END IF;
      END LOOP;
      FOR kk IN SELECT unnest(ARRAY['auto_map', 'cleanup', 'match_lists']) LOOP
        IF NOT jsonb_exists(s, kk) THEN
          errs := errs || public.reg_err_item('/sections/import_wizard/' || kk, 'required', 'Required.');
        END IF;
      END LOOP;
    END IF;
  END IF;
$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"import_wizard"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no field_pwa section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add || seed_marker);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/import_wizard' IN def) = 0 THEN
    IF position(list_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no section list to patch'; END IF;
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no field_pwa block to patch'; END IF;
    EXECUTE replace(replace(def, list_marker, list_add), block_marker, block_add || block_marker);
  END IF;
END $$;
