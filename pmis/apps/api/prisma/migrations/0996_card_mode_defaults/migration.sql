-- 0996_card_mode_defaults: the phone card mode of the list screens. One additive change: the section "cards" of the guarded ui.features setting
--   (Settings > Screens > Interface): `off` is a list of screen keys that keep the full table on a phone (at most 100), `lines` maps a screen key to the
--   column ids shown as its two key lines on the card (at most 2 each, at most 100 screens). Default empty: cards on, the code picks the lines.
--   Presentation only: no table, no permission change. The stored text of ui_features_seed() and ui_features_validate() is patched IN PLACE and
--   idempotently, so every section added by other migrations stays.
-- Mirror: db/sql/0996_card_mode_defaults.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  seed_marker text := '"panel": {';
  seed_add text := '"cards": {"off": [], "lines": {}}, ';
  list_marker text := '''panel'', ''data_hub''';
  list_add text := '''panel'', ''data_hub'', ''cards''';
  block_marker text := '  s := p_sections -> ''panel'';';
  block_add text := $blk$  s := p_sections -> 'cards';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/cards', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('off', 'lines') THEN errs := errs || public.reg_err_item('/sections/cards/' || kk, 'unknown_key', 'Unknown key.'); END IF;
      END LOOP;
      IF s -> 'off' IS NOT NULL THEN
        IF jsonb_typeof(s -> 'off') <> 'array' THEN
          errs := errs || public.reg_err_item('/sections/cards/off', 'invalid', 'A list of screen keys.');
        ELSIF jsonb_array_length(s -> 'off') > 100 THEN
          errs := errs || public.reg_err_item('/sections/cards/off', 'out_of_range', 'At most 100 screens.');
        ELSIF EXISTS (SELECT 1 FROM jsonb_array_elements(s -> 'off') e WHERE jsonb_typeof(e) <> 'string' OR (e #>> '{}') !~ '^[a-z][a-z0-9_.-]{0,60}$') THEN
          errs := errs || public.reg_err_item('/sections/cards/off', 'invalid', 'Screen keys are short lowercase ids.');
        END IF;
      END IF;
      IF s -> 'lines' IS NOT NULL THEN
        IF jsonb_typeof(s -> 'lines') <> 'object' THEN
          errs := errs || public.reg_err_item('/sections/cards/lines', 'invalid', 'An object of screen keys.');
        ELSIF (SELECT count(*) FROM jsonb_object_keys(s -> 'lines')) > 100 THEN
          errs := errs || public.reg_err_item('/sections/cards/lines', 'out_of_range', 'At most 100 screens.');
        ELSIF EXISTS (SELECT 1 FROM jsonb_each(s -> 'lines') l WHERE l.key !~ '^[a-z][a-z0-9_.-]{0,60}$' OR jsonb_typeof(l.value) <> 'array'
                        OR EXISTS (SELECT 1 FROM jsonb_array_elements(l.value) e WHERE jsonb_typeof(e) <> 'string' OR (e #>> '{}') !~ '^[A-Za-z0-9_.:-]{1,60}$')) THEN
          errs := errs || public.reg_err_item('/sections/cards/lines', 'invalid', 'Each screen maps to a list of column ids.');
        ELSIF EXISTS (SELECT 1 FROM jsonb_each(s -> 'lines') l WHERE jsonb_array_length(l.value) > 2) THEN
          errs := errs || public.reg_err_item('/sections/cards/lines', 'out_of_range', 'At most 2 key lines per screen.');
        END IF;
      END IF;
    END IF;
  END IF;

$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"cards": {' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no panel section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add || seed_marker);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/cards' IN def) = 0 THEN
    IF position(list_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no section list to patch'; END IF;
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no panel block to patch'; END IF;
    EXECUTE replace(replace(def, list_marker, list_add), block_marker, block_add || block_marker);
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('card_mode_defaults_applied', 'workflow', NULL,
        jsonb_build_object('ui_features', 'section cards added to ui.features', 'off', '[]'::jsonb),
        'Phone card mode setting section, empty by default (migration 0996, contract 0.15.996).');

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ui_features_seed()', 'ui_features_validate(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
END $$;
