-- 202701021405_register_seen: "new since your last visit" counters on the register menu items (ENG-17, migration 1459, contract 0.15.1459). Owner-approved
-- grant list (2026-12-01 17:24): one personal table with RLS and SELECT only for the app role, one SECURITY DEFINER function that writes it, counts read
-- under the caller's own rights, no new permission. The switch is Settings > Screens (ui.features, section nav_counts: enabled; default OFF).
-- Mirror: apps/api/prisma/migrations/202701021405_register_seen/migration.sql (kept byte-identical).
--   1. register_seen: one row per user and register, the time that user last opened the register (home_view_pins shape, migration 0344).
--   2. reg_mark_seen(text): sets the caller's own row to now(); the register must exist and be active (the API checks the view right first).
--   3. ui_features_seed() and ui_features_validate(jsonb) are patched in place and idempotently with the section nav_counts (same mechanism as 1076).
--   4. data_reset_plan() keeps register_seen (a personal display preference, like home_view_pins).

SELECT set_config('app.region_ids', '*', true);

CREATE TABLE register_seen (
  user_id      uuid NOT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE CASCADE,
  register_key text NOT NULL REFERENCES register_definitions(register_key) ON UPDATE CASCADE ON DELETE CASCADE,
  seen_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, register_key)
);

ALTER TABLE register_seen ENABLE ROW LEVEL SECURITY;
ALTER TABLE register_seen FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON register_seen FOR SELECT USING (app_is_seeding() OR user_id = app_actor());
CREATE POLICY rls_seed_write ON register_seen FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());

CREATE OR REPLACE FUNCTION reg_mark_seen(p_key text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'not_signed_in' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = p_key AND d.is_active) THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;
  INSERT INTO public.register_seen (user_id, register_key, seen_at) VALUES (a, p_key, now())
  ON CONFLICT (user_id, register_key) DO UPDATE SET seen_at = excluded.seen_at;
  RETURN jsonb_build_object('register_key', p_key, 'seen', true);
END $$;

DO $$
BEGIN
  ALTER TABLE register_seen OWNER TO sham_definer;
  ALTER FUNCTION reg_mark_seen(text) OWNER TO sham_definer;
  REVOKE ALL ON FUNCTION reg_mark_seen(text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION reg_mark_seen(text) TO sham_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT SELECT ON register_seen TO sham_app;
    GRANT EXECUTE ON FUNCTION reg_mark_seen(text) TO sham_app;
  END IF;
END $$;

DO $$
DECLARE
  def text;
  seed_marker text := '"field_pwa": {';
  seed_add text := '"nav_counts": {"enabled": false}, ';
  list_marker text := '''field_pwa'', ';
  list_add text := '''field_pwa'', ''nav_counts'', ';
  block_marker text := '  s := p_sections -> ''field_pwa'';';
  block_add text := $blk$  s := p_sections -> 'nav_counts';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/nav_counts', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('enabled') THEN errs := errs || public.reg_err_item('/sections/nav_counts/' || kk, 'unknown_key', 'Unknown key.');
        ELSIF jsonb_typeof(s -> kk) <> 'boolean' THEN errs := errs || public.reg_err_item('/sections/nav_counts/' || kk, 'invalid', 'true or false.'); END IF;
      END LOOP;
    END IF;
  END IF;

$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"nav_counts"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no field_pwa section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add || seed_marker);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/nav_counts' IN def) = 0 THEN
    IF position(list_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no section list to patch'; END IF;
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no field_pwa block to patch'; END IF;
    EXECUTE replace(replace(def, list_marker, list_add), block_marker, block_add || block_marker);
  END IF;
END $$;

-- Data reset coverage (0152): register_seen is a personal display preference (KEEP). data_reset_plan() is an accumulating function: patch the stored
-- text idempotently (0361 pattern), never redefine it from an old base.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''register_seen''' IN def) = 0 THEN
    IF position('''saved_views''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    def := replace(def, '''saved_views''', '''saved_views'', ''register_seen''');
  END IF;
  EXECUTE def;
END $$;

GRANT SELECT, UPDATE ON public.register_seen TO pmis_reset_owner;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('register_seen_applied', 'workflow', NULL,
        jsonb_build_object('table', 'register_seen', 'function', 'reg_mark_seen(text)', 'ui_features', 'section nav_counts added to ui.features'),
        'Register menu counters "new since your last visit" (ENG-17, migration 1459): personal table with RLS, SELECT only for the app role, one definer function, default off. (migration 1459, contract 0.15.1459).');
