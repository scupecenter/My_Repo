-- 202701021649_unsaved_guard_pages: R3-6 rollout completion (decRC-1) - the leave guard and the server form drafts reach the standalone
-- typed pages (a new site, an employee id, an intake review, a template mapping), so the guard gains the area `pages`.
-- Mirror: apps/api/prisma/migrations/202701021649_unsaved_guard_pages/migration.sql (kept byte-identical in db/sql/202701021649_unsaved_guard_pages.sql).
--
-- Additive. The section unsaved_guard of ui.features gains the key pages (boolean, default true): the standalone data-entry pages
-- outside dialogs, drawers, inline edits and Settings. ui_features_seed() and ui_features_validate(jsonb) are patched in place and
-- idempotently (the 1076 and 1444 pattern); the setting is still written only through admin_set_ui_features (existing guard, reason,
-- If-Match, audit). The sign-in and security pages never carry a draft and are not part of the area. No new table, column, routine or grant.

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  seed_marker text := '"unsaved_guard": {"enabled": true, "settings": true, "dialogs": true, "drawers": true, "inline": true, "composers": true, "navigation": true}';
  seed_add text := '"unsaved_guard": {"enabled": true, "settings": true, "dialogs": true, "drawers": true, "inline": true, "composers": true, "navigation": true, "pages": true}';
  list_marker text := '''enabled'', ''settings'', ''dialogs'', ''drawers'', ''inline'', ''composers'', ''navigation''';
  list_add text := '''enabled'', ''settings'', ''dialogs'', ''drawers'', ''inline'', ''composers'', ''navigation'', ''pages''';
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"pages": true}' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no unsaved_guard section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('''pages''' IN def) = 0 THEN
    IF position(list_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no unsaved_guard key list to patch'; END IF;
    EXECUTE replace(def, list_marker, list_add);
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ui_features_seed()', 'ui_features_validate(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
  END LOOP;
END $$;
