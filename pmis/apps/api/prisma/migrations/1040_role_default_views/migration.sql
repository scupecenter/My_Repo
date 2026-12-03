-- 1040_role_default_views (work item V-6): a default saved view per role and screen, set in Settings > Screens > Interface.
-- ui.features (the guarded setting) gains one section:
--   role_views {items} - up to 100 entries {role_id, screen_key, view_id} (default none). A person with no default view of their own opens the entry of their role, only when the view is one they can already see. A display preference: it shares nothing and changes no right.
-- ui_features_seed() and ui_features_validate(jsonb) are patched IN PLACE and idempotently (never rebuilt from an old base),
-- so every section added by other migrations stays. No table, no permission change.
-- Mirror: apps/api/prisma/migrations/1040_role_default_views/migration.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  seed_marker text := '"panel": {';
  seed_add text := '"role_views": {"items": []}, ';
  list_marker text := '''panel'', ''data_hub'', ''map''';
  list_add text := '''panel'', ''data_hub'', ''map'', ''role_views''';
  block_marker text := '  s := p_sections -> ''panel'';';
  block_add text := $blk$  s := p_sections -> 'role_views';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/role_views', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk <> 'items' THEN errs := errs || public.reg_err_item('/sections/role_views/' || kk, 'unknown_key', 'Unknown key.'); END IF;
      END LOOP;
      IF s -> 'items' IS NOT NULL THEN
        IF jsonb_typeof(s -> 'items') IS DISTINCT FROM 'array' OR jsonb_array_length(s -> 'items') > 100 THEN
          errs := errs || public.reg_err_item('/sections/role_views/items', 'invalid', 'A list of at most 100 entries.');
        ELSIF EXISTS (
          SELECT 1 FROM jsonb_array_elements(s -> 'items') e
          WHERE NOT (jsonb_typeof(e) = 'object' AND e ?& ARRAY['role_id', 'screen_key', 'view_id']
                 AND (SELECT count(*) FROM jsonb_object_keys(e)) = 3
                 AND (e ->> 'role_id') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
                 AND (e ->> 'view_id') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
                 AND (e ->> 'screen_key') ~ '^[a-z][a-z0-9_-]{0,39}$')
        ) THEN
          errs := errs || public.reg_err_item('/sections/role_views/items', 'invalid', 'Each entry needs role_id, screen_key and view_id.');
        END IF;
      END IF;
    END IF;
  END IF;

$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"role_views"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no panel section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add || seed_marker);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/role_views' IN def) = 0 THEN
    IF position(list_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no section list tail to patch'; END IF;
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no panel block to patch'; END IF;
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
VALUES ('role_views_applied', 'workflow', NULL,
        jsonb_build_object('ui_features', 'section role_views added to ui.features'),
        'The default view per role is configurable in Settings (migration 1040, V-6, contract 0.15.1040).');
