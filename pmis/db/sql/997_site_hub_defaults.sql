-- 0997_site_hub_defaults: the Site Hub (one table of full site data with a scope filter). One additive change: the section "site_hub" of the guarded ui.features setting
--   (Settings > Screens > Interface): `pinned` is the number of pinned columns (0 to 6, default 2), `scopes` the order of the scope filter (keys of the Site Master menus), `default_scopes` the scopes on when
--   nobody chose (empty = all), `hidden_cols` the Master column numbers hidden in the Hub, `names` the display names of the Hub (`hub`, never deletable) and its sub-menus, each a {key, en, ar} row in the
--   owner format of apps/web/src/lib/siteMasterMenus.ts (built-in keys hub, design_acq, sow, cw, te, hoto, om, dismantle seventh and last; an admin may
--   rename any row, delete a sub-menu row and add a custom row with a new key, at most 20 rows; en/ar 1 to 60 characters, unique in each language). Presentation only:
--   no table and no permission change. Patched IN PLACE and idempotently.
--   Presentation only: no table, no permission change. The stored text of ui_features_seed() and ui_features_validate() is patched IN PLACE and
--   idempotently, so every section added by other migrations stays.
-- Mirror: db/sql/997_site_hub_defaults.sql (kept byte-identical).
-- The names key check aliases jsonb_object_keys AS key_name: ui_features_validate declares a variable k,
-- and an alias k would be ambiguous (plpgsql variable_conflict=error), raising on any payload carrying names.

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  seed_marker text := '"panel": {';
  seed_add text := '"site_hub": {"pinned": 2, "scopes": [], "default_scopes": [], "hidden_cols": [], "names": [{"key": "hub", "en": "Site Hub", "ar": "مركز المواقع"}, {"key": "design_acq", "en": "Design & Acquisition", "ar": "التصميم والاستحواذ"}, {"key": "sow", "en": "SOW", "ar": "نطاق العمل"}, {"key": "cw", "en": "CW", "ar": "الأعمال المدنية"}, {"key": "te", "en": "TE", "ar": "التركيبات"}, {"key": "hoto", "en": "HOTO", "ar": "التسليم والإغلاق"}, {"key": "om", "en": "O&M", "ar": "التشغيل والصيانة"}, {"key": "dismantle", "en": "Dismantle", "ar": "الفك"}]}, ';
  list_marker text := '''panel'', ''data_hub''';
  list_add text := '''panel'', ''data_hub'', ''site_hub''';
  block_marker text := '  s := p_sections -> ''panel'';';
  block_add text := $blk$  s := p_sections -> 'site_hub';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/site_hub', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('pinned', 'scopes', 'default_scopes', 'hidden_cols', 'names') THEN errs := errs || public.reg_err_item('/sections/site_hub/' || kk, 'unknown_key', 'Unknown key.'); END IF;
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
        ELSIF jsonb_array_length(s -> 'scopes') > 20 THEN
          errs := errs || public.reg_err_item('/sections/site_hub/scopes', 'out_of_range', 'At most 20 scopes.');
        ELSIF EXISTS (SELECT 1 FROM jsonb_array_elements(s -> 'scopes') e WHERE jsonb_typeof(e) <> 'string' OR (e #>> '{}') !~ '^[a-z][a-z0-9_]{0,40}$')
           OR (SELECT count(*) FROM jsonb_array_elements_text(s -> 'scopes')) <> (SELECT count(DISTINCT x) FROM jsonb_array_elements_text(s -> 'scopes') x) THEN
          errs := errs || public.reg_err_item('/sections/site_hub/scopes', 'invalid', 'Scope keys are short lowercase ids, each once.');
        END IF;
      END IF;
      IF s -> 'default_scopes' IS NOT NULL THEN
        IF jsonb_typeof(s -> 'default_scopes') <> 'array' THEN
          errs := errs || public.reg_err_item('/sections/site_hub/default_scopes', 'invalid', 'A list of scope keys.');
        ELSIF jsonb_array_length(s -> 'default_scopes') > 20 THEN
          errs := errs || public.reg_err_item('/sections/site_hub/default_scopes', 'out_of_range', 'At most 20 scopes.');
        ELSIF EXISTS (SELECT 1 FROM jsonb_array_elements(s -> 'default_scopes') e WHERE jsonb_typeof(e) <> 'string' OR (e #>> '{}') !~ '^[a-z][a-z0-9_]{0,40}$')
           OR (SELECT count(*) FROM jsonb_array_elements_text(s -> 'default_scopes')) <> (SELECT count(DISTINCT x) FROM jsonb_array_elements_text(s -> 'default_scopes') x) THEN
          errs := errs || public.reg_err_item('/sections/site_hub/default_scopes', 'invalid', 'Scope keys are short lowercase ids, each once.');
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
      IF s -> 'names' IS NOT NULL THEN
        IF jsonb_typeof(s -> 'names') <> 'array' THEN
          errs := errs || public.reg_err_item('/sections/site_hub/names', 'invalid', 'A list of {key, en, ar} names.');
        ELSIF jsonb_array_length(s -> 'names') > 20 THEN
          errs := errs || public.reg_err_item('/sections/site_hub/names', 'out_of_range', 'At most 20 names: the Hub, its seven sub-menus and admin-added rows.');
        ELSIF (SELECT count(*) FROM jsonb_array_elements(s -> 'names') e WHERE e ->> 'key' = 'hub') <> 1
           OR EXISTS (SELECT 1 FROM jsonb_array_elements(s -> 'names') e
                      WHERE jsonb_typeof(e) <> 'object'
                         OR (e ->> 'key') !~ '^[a-z][a-z0-9_]{0,40}$'
                         OR EXISTS (SELECT 1 FROM jsonb_object_keys(CASE WHEN jsonb_typeof(e) = 'object' THEN e ELSE '{}'::jsonb END) AS key_name WHERE key_name NOT IN ('key', 'en', 'ar'))
                         OR jsonb_typeof(e -> 'en') IS DISTINCT FROM 'string' OR char_length(btrim(e ->> 'en')) NOT BETWEEN 1 AND 60
                         OR jsonb_typeof(e -> 'ar') IS DISTINCT FROM 'string' OR char_length(btrim(e ->> 'ar')) NOT BETWEEN 1 AND 60
                         OR (SELECT count(*) FROM jsonb_array_elements(s -> 'names') d WHERE d ->> 'key' = e ->> 'key') > 1
                         OR (SELECT count(*) FROM jsonb_array_elements(s -> 'names') d WHERE lower(regexp_replace(btrim(d ->> 'en'), '\s+', ' ', 'g')) = lower(regexp_replace(btrim(e ->> 'en'), '\s+', ' ', 'g'))) > 1
                         OR (SELECT count(*) FROM jsonb_array_elements(s -> 'names') d WHERE lower(regexp_replace(btrim(d ->> 'ar'), '\s+', ' ', 'g')) = lower(regexp_replace(btrim(e ->> 'ar'), '\s+', ' ', 'g'))) > 1) THEN
          errs := errs || public.reg_err_item('/sections/site_hub/names', 'invalid', 'Names are {key, en, ar} rows: the Hub row once and never deleted, every key once, en and ar 1 to 60 characters and unique in each language.');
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
SELECT 'site_hub_defaults_applied', 'workflow', NULL,
        jsonb_build_object('ui_features', 'section site_hub added to ui.features', 'pinned', to_jsonb(2)),
        'Site Hub setting section, defaults: 2 pinned columns, all scopes, nothing hidden, default names for the Hub and its seven sub-menus (migration 0997, contract 0.15.997).'
WHERE NOT EXISTS (SELECT 1 FROM audit_log WHERE action = 'site_hub_defaults_applied');

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ui_features_seed()', 'ui_features_validate(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
END $$;
