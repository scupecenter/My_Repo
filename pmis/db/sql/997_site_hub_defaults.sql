-- 0997_site_hub_defaults: the Site Hub (one table of full site data with a scope filter). One additive change: the section "site_hub" of the guarded ui.features setting
--   (Settings > Screens > Interface): `pinned` is the number of pinned columns (0 to 6, default 2), `scopes` the order of the scope filter (keys of the Site Master menus), `default_scopes` the scopes on when
--   nobody chose (empty = all), `hidden_cols` the Master column numbers hidden in the Hub. Presentation only: no table and no permission change. Patched IN PLACE and idempotently.
--   Presentation only: no table, no permission change. The stored text of ui_features_seed() and ui_features_validate() is patched IN PLACE and
--   idempotently, so every section added by other migrations stays.
-- Mirror: db/sql/997_site_hub_defaults.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  seed_marker text := '"panel": {';
  seed_add text := '"site_hub": {"pinned": 2, "scopes": [], "default_scopes": [], "hidden_cols": []}, ';
  list_marker text := '''panel'', ''data_hub''';
  list_add text := '''panel'', ''data_hub'', ''site_hub''';
  block_marker text := '  s := p_sections -> ''panel'';';
  block_add text := $blk$  s := p_sections -> 'site_hub';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/site_hub', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('pinned', 'scopes', 'default_scopes', 'hidden_cols') THEN errs := errs || public.reg_err_item('/sections/site_hub/' || kk, 'unknown_key', 'Unknown key.'); END IF;
      END LOOP;
      IF s -> 'pinned' IS NOT NULL THEN
        IF jsonb_typeof(s -> 'pinned') <> 'number' OR (s ->> 'pinned') !~ '^[0-9]+$' THEN
          errs := errs || public.reg_err_item('/sections/site_hub/pinned', 'invalid', 'A whole number.');
        ELSIF (s ->> 'pinned')::int > 6 THEN
          errs := errs || public.reg_err_item('/sections/site_hub/pinned', 'out_of_range', '0 to 6 pinned columns.');
        END IF;
      END IF;
      IF s -> 'scopes' IS NOT NULL THEN
        IF jsonb_typeof(s -> 'scopes') <> 'array' THEN
          errs := errs || public.reg_err_item('/sections/site_hub/scopes', 'invalid', 'A list of scope keys.');
        ELSIF jsonb_array_length(s -> 'scopes') > 12 THEN
          errs := errs || public.reg_err_item('/sections/site_hub/scopes', 'out_of_range', 'At most 12 scopes.');
        ELSIF EXISTS (SELECT 1 FROM jsonb_array_elements(s -> 'scopes') e WHERE jsonb_typeof(e) <> 'string' OR (e #>> '{}') !~ '^[a-z][a-z0-9_]{0,40}$') THEN
          errs := errs || public.reg_err_item('/sections/site_hub/scopes', 'invalid', 'Scope keys are short lowercase ids.');
        END IF;
      END IF;
      IF s -> 'default_scopes' IS NOT NULL THEN
        IF jsonb_typeof(s -> 'default_scopes') <> 'array' THEN
          errs := errs || public.reg_err_item('/sections/site_hub/default_scopes', 'invalid', 'A list of scope keys.');
        ELSIF jsonb_array_length(s -> 'default_scopes') > 12 THEN
          errs := errs || public.reg_err_item('/sections/site_hub/default_scopes', 'out_of_range', 'At most 12 scopes.');
        ELSIF EXISTS (SELECT 1 FROM jsonb_array_elements(s -> 'default_scopes') e WHERE jsonb_typeof(e) <> 'string' OR (e #>> '{}') !~ '^[a-z][a-z0-9_]{0,40}$') THEN
          errs := errs || public.reg_err_item('/sections/site_hub/default_scopes', 'invalid', 'Scope keys are short lowercase ids.');
        END IF;
      END IF;
      IF s -> 'hidden_cols' IS NOT NULL THEN
        IF jsonb_typeof(s -> 'hidden_cols') <> 'array' THEN
          errs := errs || public.reg_err_item('/sections/site_hub/hidden_cols', 'invalid', 'A list of column numbers.');
        ELSIF jsonb_array_length(s -> 'hidden_cols') > 400 THEN
          errs := errs || public.reg_err_item('/sections/site_hub/hidden_cols', 'out_of_range', 'At most 400 columns.');
        ELSIF EXISTS (SELECT 1 FROM jsonb_array_elements(s -> 'hidden_cols') e WHERE jsonb_typeof(e) <> 'number' OR (e #>> '{}') !~ '^[0-9]{1,4}$') THEN
          errs := errs || public.reg_err_item('/sections/site_hub/hidden_cols', 'invalid', 'Column numbers are whole numbers.');
        END IF;
      END IF;
    END IF;
  END IF;

$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"site_hub": {' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no panel section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add || seed_marker);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/site_hub' IN def) = 0 THEN
    IF position(list_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no section list to patch'; END IF;
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no panel block to patch'; END IF;
    EXECUTE replace(replace(def, list_marker, list_add), block_marker, block_add || block_marker);
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('site_hub_defaults_applied', 'workflow', NULL,
        jsonb_build_object('ui_features', 'section site_hub added to ui.features', 'pinned', to_jsonb(2)),
        'Site Hub setting section, defaults: 2 pinned columns, all scopes, nothing hidden (migration 0997, contract 0.15.997).');

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ui_features_seed()', 'ui_features_validate(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
END $$;
