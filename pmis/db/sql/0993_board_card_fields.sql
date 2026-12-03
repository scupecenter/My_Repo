-- 0993_board_card_fields: the default fields shown on the cards of a register board. One additive change: the section "board_cards" of the guarded
--   ui.features setting (Settings > Screens > Interface): `fields` is an object of register key to a list of up to 4 field codes. A register with no entry
--   shows no field on its cards (as before). A person's own choice (Card fields menu, kept in the URL and in saved views) wins over this default.
--   No table, no permission change; the cards still show only what the field rules let the reader see. The stored text of ui_features_seed() and
--   ui_features_validate() is patched IN PLACE and idempotently (never rebuilt from an old base), so every section added by other migrations stays.
-- Mirror: db/sql/993_board_card_fields.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  seed_marker text := '"panel": {';
  seed_add text := '"board_cards": {"fields": {}}, ';
  list_marker text := '''panel'', ''data_hub''';
  list_add text := '''panel'', ''data_hub'', ''board_cards''';
  block_marker text := '  s := p_sections -> ''panel'';';
  block_add text := $blk$  s := p_sections -> 'board_cards';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/board_cards', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('fields') THEN errs := errs || public.reg_err_item('/sections/board_cards/' || kk, 'unknown_key', 'Unknown key.'); END IF;
      END LOOP;
      IF s -> 'fields' IS NOT NULL THEN
        IF jsonb_typeof(s -> 'fields') <> 'object' THEN
          errs := errs || public.reg_err_item('/sections/board_cards/fields', 'invalid', 'An object of register key to a list of field codes.');
        ELSE
          FOR kk IN SELECT jsonb_object_keys(s -> 'fields') LOOP
            IF kk !~ '^[a-z][a-z0-9_-]{0,60}$' THEN
              errs := errs || public.reg_err_item('/sections/board_cards/fields/' || kk, 'invalid', 'Not a register key.');
            ELSIF jsonb_typeof(s -> 'fields' -> kk) <> 'array' THEN
              errs := errs || public.reg_err_item('/sections/board_cards/fields/' || kk, 'invalid', 'A list of field codes.');
            ELSIF jsonb_array_length(s -> 'fields' -> kk) > 4 THEN
              errs := errs || public.reg_err_item('/sections/board_cards/fields/' || kk, 'out_of_range', 'At most 4 fields.');
            ELSIF EXISTS (SELECT 1 FROM jsonb_array_elements(s -> 'fields' -> kk) e WHERE jsonb_typeof(e) <> 'string' OR (e #>> '{}') !~ '^[A-Za-z0-9_.-]{1,60}$') THEN
              errs := errs || public.reg_err_item('/sections/board_cards/fields/' || kk, 'invalid', 'Field codes are text of up to 60 characters.');
            END IF;
          END LOOP;
        END IF;
      END IF;
    END IF;
  END IF;

$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"board_cards"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no panel section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add || seed_marker);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/board_cards' IN def) = 0 THEN
    IF position(list_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no section list to patch'; END IF;
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no panel block to patch'; END IF;
    EXECUTE replace(replace(def, list_marker, list_add), block_marker, block_add || block_marker);
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('board_card_fields_applied', 'workflow', NULL,
        jsonb_build_object('ui_features', 'section board_cards added to ui.features', 'fields', '{}'::jsonb),
        'Default card fields per register board setting section, empty by default (migration 0993, contract 0.15.993).');

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ui_features_seed()', 'ui_features_validate(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
END $$;
