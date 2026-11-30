-- 1401 UX-13 phase 2: the per-screen table preferences (column order, hidden columns, widths, density, display options; browser key `pmis.table.<screen>.<user>`) move to the server, per user and screen.
-- Why: they are lost with a new device or a cleared browser. Additive; personal display preference, no permission change (a column hidden by permission is still never shown: the web reconciles the stored value with the permitted columns).
--   user_table_prefs (user_id, screen, prefs jsonb, updated_at) with row level security (own rows).
--   my_table_prefs()                     -> {screen: prefs}
--   my_table_pref_save(screen, prefs)    -> one screen; NULL or {} removes it; at most 16 kB
--   my_table_prefs_import(prefs jsonb)   -> one-time, idempotent: a screen that already has server prefs is kept (server copy wins)
CREATE TABLE IF NOT EXISTS user_table_prefs (
  user_id    uuid NOT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE CASCADE,
  screen     text NOT NULL CHECK (length(screen) BETWEEN 1 AND 80),
  prefs      jsonb NOT NULL CHECK (jsonb_typeof(prefs) = 'object' AND pg_column_size(prefs) <= 16384),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, screen)
);
ALTER TABLE user_table_prefs ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_table_prefs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_select ON user_table_prefs;
DROP POLICY IF EXISTS rls_seed_write ON user_table_prefs;
CREATE POLICY rls_select ON user_table_prefs FOR SELECT USING (app_is_seeding() OR user_id = app_actor());
CREATE POLICY rls_seed_write ON user_table_prefs FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());

CREATE OR REPLACE FUNCTION my_table_prefs() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor();
BEGIN
  RETURN coalesce((SELECT jsonb_object_agg(p.screen, p.prefs) FROM public.user_table_prefs p WHERE p.user_id = a), '{}'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION my_table_pref_save(p_screen text, p_prefs jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor();
BEGIN
  IF p_screen IS NULL OR length(p_screen) NOT BETWEEN 1 AND 80 THEN
    PERFORM public.sv_fail('validation_failed', 'Unknown screen.', '{"errors":[{"path":"/screen","code":"invalid"}]}');
  END IF;
  IF p_prefs IS NULL OR p_prefs = '{}'::jsonb THEN
    DELETE FROM public.user_table_prefs WHERE user_id = a AND screen = p_screen;
    RETURN jsonb_build_object('screen', p_screen, 'prefs', NULL);
  END IF;
  IF jsonb_typeof(p_prefs) <> 'object' OR pg_column_size(p_prefs) > 16384 THEN
    PERFORM public.sv_fail('validation_failed', 'The preferences are not valid.', '{"errors":[{"path":"/prefs","code":"invalid"}]}');
  END IF;
  INSERT INTO public.user_table_prefs (user_id, screen, prefs) VALUES (a, p_screen, p_prefs)
    ON CONFLICT (user_id, screen) DO UPDATE SET prefs = EXCLUDED.prefs, updated_at = now();
  RETURN jsonb_build_object('screen', p_screen, 'prefs', p_prefs);
END $$;

CREATE OR REPLACE FUNCTION my_table_prefs_import(p_prefs jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor(); k text; v jsonb; imported integer := 0; skipped integer := 0; n integer;
BEGIN
  IF p_prefs IS NULL OR jsonb_typeof(p_prefs) <> 'object' THEN
    PERFORM public.sv_fail('validation_failed', 'Send an object of preferences by screen.', '{"errors":[{"path":"/prefs","code":"invalid"}]}');
  END IF;
  IF (SELECT count(*) FROM jsonb_object_keys(p_prefs)) > 200 THEN
    PERFORM public.sv_fail('validation_failed', 'At most 200 screens.', '{"errors":[{"path":"/prefs","code":"too_many"}]}');
  END IF;
  FOR k, v IN SELECT * FROM jsonb_each(p_prefs) LOOP
    IF length(k) NOT BETWEEN 1 AND 80 OR jsonb_typeof(v) <> 'object' OR v = '{}'::jsonb OR pg_column_size(v) > 16384 THEN skipped := skipped + 1; CONTINUE; END IF;
    INSERT INTO public.user_table_prefs (user_id, screen, prefs) VALUES (a, k, v) ON CONFLICT (user_id, screen) DO NOTHING;
    GET DIAGNOSTICS n = ROW_COUNT;
    imported := imported + n; skipped := skipped + (1 - n);
  END LOOP;
  RETURN jsonb_build_object('imported', imported, 'skipped', skipped, 'prefs', public.my_table_prefs());
END $$;

DO $$
BEGIN
  ALTER FUNCTION my_table_prefs() OWNER TO pmis_definer;
  ALTER FUNCTION my_table_pref_save(text, jsonb) OWNER TO pmis_definer;
  ALTER FUNCTION my_table_prefs_import(jsonb) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION my_table_prefs(), my_table_pref_save(text, jsonb), my_table_prefs_import(jsonb) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION my_table_prefs(), my_table_pref_save(text, jsonb), my_table_prefs_import(jsonb) TO pmis_definer;
  GRANT SELECT, INSERT, UPDATE, DELETE ON user_table_prefs TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT SELECT ON user_table_prefs TO pmis_app;
    GRANT EXECUTE ON FUNCTION my_table_prefs(), my_table_pref_save(text, jsonb), my_table_prefs_import(jsonb) TO pmis_app;
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''user_table_prefs''' IN def) = 0 THEN
    IF position('''dash_user_layouts''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    def := replace(def, '''dash_user_layouts''', '''dash_user_layouts'', ''user_table_prefs''');
  END IF;
  EXECUTE def;
END $$;
GRANT SELECT, UPDATE ON public.user_table_prefs TO pmis_reset_owner;
