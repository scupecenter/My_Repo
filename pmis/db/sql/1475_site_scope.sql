-- 1475_site_scope (contract 0.15.1475, VIS-1): the site scope of each role. Mirror: db/sql/1475_site_scope.sql (kept byte-identical).
--
-- WHAT THIS PART ADDS: the ui.features section site_scope (patched in place like 1076): per role code 'all' (every site of the role's regions) or 'assigned'
-- (only the sites assigned to the person in the Daily Plan), and the days around the plan date. The seed makes the two Site Engineer roles 'assigned'.
-- The row-level rule that applies the setting is a separate part of this migration, added only after it is approved (see docs/plans/specs/site-engineer-assigned-sites.md).
-- Additive. SAFE TO REPEAT.

SELECT set_config('app.region_ids', '*', true);

-- ui.features: add the section site_scope to the seed and the validator, in place and idempotently (the pattern of migration 1076).
DO $$
DECLARE
  def text;
  seed_marker text := '"field_pwa": {';
  seed_add text := '"site_scope": {"role_modes": {"SITE_ENG_CW": "assigned", "SITE_ENG_TE": "assigned"}, "window_days_back": 1, "window_days_ahead": 7}, ';
  list_marker text := '''field_pwa'', ';
  list_add text := '''field_pwa'', ''site_scope'', ';
  block_marker text := '  s := p_sections -> ''field_pwa'';';
  block_add text := $blk$  s := p_sections -> 'site_scope';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/site_scope', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('role_modes', 'window_days_back', 'window_days_ahead') THEN errs := errs || public.reg_err_item('/sections/site_scope/' || kk, 'unknown_key', 'Unknown key.');
        ELSIF kk = 'role_modes' THEN
          IF jsonb_typeof(s -> kk) <> 'object' THEN errs := errs || public.reg_err_item('/sections/site_scope/role_modes', 'invalid', 'An object of role code and mode.');
          ELSIF EXISTS (SELECT 1 FROM jsonb_each(s -> kk) e WHERE jsonb_typeof(e.value) <> 'string' OR e.value #>> '{}' NOT IN ('all', 'assigned')) THEN errs := errs || public.reg_err_item('/sections/site_scope/role_modes', 'invalid', 'all or assigned.');
          END IF;
        ELSIF kk = 'window_days_back' AND (jsonb_typeof(s -> kk) <> 'number' OR (s ->> kk)::numeric <> trunc((s ->> kk)::numeric) OR (s ->> kk)::numeric NOT BETWEEN 0 AND 30) THEN errs := errs || public.reg_err_item('/sections/site_scope/' || kk, 'out_of_range', '0 to 30.');
        ELSIF kk = 'window_days_ahead' AND (jsonb_typeof(s -> kk) <> 'number' OR (s ->> kk)::numeric <> trunc((s ->> kk)::numeric) OR (s ->> kk)::numeric NOT BETWEEN 0 AND 60) THEN errs := errs || public.reg_err_item('/sections/site_scope/' || kk, 'out_of_range', '0 to 60.');
        END IF;
      END LOOP;
    END IF;
  END IF;

$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"site_scope"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no field_pwa section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add || seed_marker);
  END IF;
  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/site_scope' IN def) = 0 THEN
    IF position(list_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no section list to patch'; END IF;
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no field_pwa block to patch'; END IF;
    EXECUTE replace(replace(def, list_marker, list_add), block_marker, block_add || block_marker);
  END IF;
END $$;
