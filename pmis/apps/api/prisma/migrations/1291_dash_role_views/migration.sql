-- 1291_dash_role_views: FINAL-D5, per-role dashboard views. Which dashboard parts (PMO, CW, TE) and which cards a role is shown, a Settings entry under Screens > Dashboard. Layout only, default off.
-- ui_features_seed() and ui_features_validate(jsonb) are patched IN PLACE and idempotently, so every section added by other migrations stays. Additive; no permission change.
-- Mirror: apps/api/prisma/migrations/1291_dash_role_views/migration.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  seed_marker text := '"field_pwa": {';
  seed_add text := '"dash_role_views": {"enabled": false, "roles": {"MANAGEMENT": {"tabs": ["pmo", "cw", "te"], "hidden": {}}, "PM": {"tabs": ["pmo"], "hidden": {}}, "CW_TL": {"tabs": ["cw"], "hidden": {}}, "TE_TL": {"tabs": ["te"], "hidden": {}}}}, ';
  list_marker text := '''field_pwa'', ';
  list_add text := '''field_pwa'', ''dash_role_views'', ';
  block_marker text := '  s := p_sections -> ''field_pwa'';';
  block_add text := $blk$  s := p_sections -> 'dash_role_views';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/dash_role_views', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('enabled', 'roles') THEN errs := errs || public.reg_err_item('/sections/dash_role_views/' || kk, 'unknown_key', 'Unknown key.'); END IF;
      END LOOP;
      IF s ? 'enabled' AND jsonb_typeof(s -> 'enabled') <> 'boolean' THEN errs := errs || public.reg_err_item('/sections/dash_role_views/enabled', 'invalid', 'true or false.'); END IF;
      IF s ? 'roles' THEN
        IF jsonb_typeof(s -> 'roles') <> 'object' THEN
          errs := errs || public.reg_err_item('/sections/dash_role_views/roles', 'invalid', 'An object keyed by role code.');
        ELSE
          FOR kk IN SELECT jsonb_object_keys(s -> 'roles') LOOP
            IF length(kk) < 1 OR length(kk) > 60 THEN errs := errs || public.reg_err_item('/sections/dash_role_views/roles/' || kk, 'invalid', 'A role code of 1 to 60 characters.');
            ELSIF jsonb_typeof(s -> 'roles' -> kk) <> 'object' THEN errs := errs || public.reg_err_item('/sections/dash_role_views/roles/' || kk, 'invalid', 'An object.');
            ELSE
              IF EXISTS (SELECT 1 FROM jsonb_object_keys(s -> 'roles' -> kk) AS ek(kname) WHERE ek.kname NOT IN ('tabs', 'hidden')) THEN errs := errs || public.reg_err_item('/sections/dash_role_views/roles/' || kk, 'unknown_key', 'Only tabs and hidden.'); END IF;
              IF NOT (s -> 'roles' -> kk ? 'tabs') OR jsonb_typeof(s -> 'roles' -> kk -> 'tabs') <> 'array'
                 OR jsonb_array_length(s -> 'roles' -> kk -> 'tabs') < 1
                 OR EXISTS (SELECT 1 FROM jsonb_array_elements(s -> 'roles' -> kk -> 'tabs') AS te(tv) WHERE jsonb_typeof(te.tv) <> 'string' OR (te.tv #>> '{}') NOT IN ('pmo', 'cw', 'te')) THEN
                errs := errs || public.reg_err_item('/sections/dash_role_views/roles/' || kk || '/tabs', 'invalid', 'One or more of pmo, cw, te.');
              END IF;
              IF s -> 'roles' -> kk ? 'hidden' THEN
                IF jsonb_typeof(s -> 'roles' -> kk -> 'hidden') <> 'object'
                   OR EXISTS (SELECT 1 FROM jsonb_each(s -> 'roles' -> kk -> 'hidden') AS hh(hk, hv) WHERE hh.hk NOT IN ('pmo', 'cw', 'te') OR jsonb_typeof(hh.hv) <> 'array' OR jsonb_array_length(hh.hv) > 60
                              OR EXISTS (SELECT 1 FROM jsonb_array_elements(hh.hv) AS cc(cv) WHERE jsonb_typeof(cc.cv) <> 'string' OR length(cc.cv #>> '{}') < 1 OR length(cc.cv #>> '{}') > 60)) THEN
                  errs := errs || public.reg_err_item('/sections/dash_role_views/roles/' || kk || '/hidden', 'invalid', 'Card codes per tab (pmo, cw, te).');
                END IF;
              END IF;
            END IF;
          END LOOP;
        END IF;
      END IF;
    END IF;
  END IF;

$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"dash_role_views"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no field_pwa section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add || seed_marker);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/dash_role_views' IN def) = 0 THEN
    IF position(list_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no section list to patch'; END IF;
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no field_pwa block to patch'; END IF;
    EXECUTE replace(replace(def, list_marker, list_add), block_marker, block_add || block_marker);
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

-- audit line for the migration itself (the same table the audited writes use)
INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('dash_role_views_applied', 'workflow', NULL,
        jsonb_build_object('ui_features', 'section dash_role_views added to ui.features'),
        'FINAL-D5 (migration 1291): per-role dashboard views. Layout only, default off. (migration 1291, contract 0.15.1291).');
