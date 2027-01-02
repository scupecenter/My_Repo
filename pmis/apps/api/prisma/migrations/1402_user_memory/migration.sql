-- 1402 UX-13 phase 3: the record memory (pinned, recent and "seen" records; browser keys `pmis.records.*`) and the recent filters of each list screen
-- (`pmis.recentfilters.<screen>`) move to the server, per user. Why: they are lost with a new device or a cleared browser. Additive; personal memory, no
-- permission change (the sidebar still reads the same record endpoint, so nothing here widens access).
--   user_memory (user_id, kind, data jsonb, updated_at), kind = `records` or `recent_filters.<screen>`, row level security (own rows).
--   my_memory()                 -> {kind: data}
--   my_memory_save(kind, data)  -> one kind; NULL, {} or [] removes it; at most 16 kB
--   my_memory_import(data)      -> idempotent: a kind the server lacks is inserted; a kind it has is merged per entry (entries the server holds win, entries only the browser has are added)
CREATE TABLE IF NOT EXISTS user_memory (
  user_id    uuid NOT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE CASCADE,
  kind       text NOT NULL CHECK (kind ~ '^(records|recent_filters\.[A-Za-z0-9_.:-]{1,60})$'),
  data       jsonb NOT NULL CHECK (jsonb_typeof(data) IN ('object', 'array') AND pg_column_size(data) <= 16384),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, kind)
);
ALTER TABLE user_memory ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_memory FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_select ON user_memory;
DROP POLICY IF EXISTS rls_seed_write ON user_memory;
CREATE POLICY rls_select ON user_memory FOR SELECT USING (app_is_seeding() OR user_id = app_actor());
CREATE POLICY rls_seed_write ON user_memory FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());

CREATE OR REPLACE FUNCTION my_memory() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor();
BEGIN
  RETURN coalesce((SELECT jsonb_object_agg(m.kind, m.data) FROM public.user_memory m WHERE m.user_id = a), '{}'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION my_memory_save(p_kind text, p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor();
BEGIN
  IF p_kind IS NULL OR p_kind !~ '^(records|recent_filters\.[A-Za-z0-9_.:-]{1,60})$' THEN
    PERFORM public.sv_fail('validation_failed', 'Unknown memory kind.', '{"errors":[{"path":"/kind","code":"invalid"}]}');
  END IF;
  IF p_data IS NULL OR p_data IN ('{}'::jsonb, '[]'::jsonb) THEN
    DELETE FROM public.user_memory WHERE user_id = a AND kind = p_kind;
    RETURN jsonb_build_object('kind', p_kind, 'data', NULL);
  END IF;
  IF jsonb_typeof(p_data) NOT IN ('object', 'array') OR pg_column_size(p_data) > 16384 THEN
    PERFORM public.sv_fail('validation_failed', 'The memory is not valid.', '{"errors":[{"path":"/data","code":"invalid"}]}');
  END IF;
  INSERT INTO public.user_memory (user_id, kind, data) VALUES (a, p_kind, p_data)
    ON CONFLICT (user_id, kind) DO UPDATE SET data = EXCLUDED.data, updated_at = now();
  RETURN jsonb_build_object('kind', p_kind, 'data', p_data);
END $$;

-- Merges two jsonb arrays, server first: an entry the server already has is kept (the server copy wins), an entry only the
-- legacy browser copy has is appended up to p_cap. p_key names the object field that identifies an entry ('id'); NULL dedupes by the whole value.
CREATE OR REPLACE FUNCTION my_memory_merge_arr(p_server jsonb, p_legacy jsonb, p_key text, p_cap integer) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, public AS $$
DECLARE out jsonb := '[]'::jsonb; e jsonb; sig text; sigs text[] := '{}';
BEGIN
  FOR e IN SELECT value FROM jsonb_array_elements(COALESCE(p_server, '[]'::jsonb)) LOOP
    sig := CASE WHEN p_key IS NULL OR jsonb_typeof(e) <> 'object' THEN e::text ELSE COALESCE(e ->> p_key, e::text) END;
    IF NOT sig = ANY(sigs) THEN sigs := sigs || sig; out := out || e; END IF;
  END LOOP;
  FOR e IN SELECT value FROM jsonb_array_elements(COALESCE(p_legacy, '[]'::jsonb)) LOOP
    sig := CASE WHEN p_key IS NULL OR jsonb_typeof(e) <> 'object' THEN e::text ELSE COALESCE(e ->> p_key, e::text) END;
    IF NOT sig = ANY(sigs) AND jsonb_array_length(out) < p_cap THEN sigs := sigs || sig; out := out || e; END IF;
  END LOOP;
  RETURN out;
END $$;

CREATE OR REPLACE FUNCTION my_memory_import(p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor(); k text; v jsonb; existing jsonb; merged jsonb; imported integer := 0; skipped integer := 0;
BEGIN
  IF p_data IS NULL OR jsonb_typeof(p_data) <> 'object' THEN
    PERFORM public.sv_fail('validation_failed', 'Send an object of memory by kind.', '{"errors":[{"path":"/data","code":"invalid"}]}');
  END IF;
  IF (SELECT count(*) FROM jsonb_object_keys(p_data)) > 200 THEN
    PERFORM public.sv_fail('validation_failed', 'At most 200 kinds.', '{"errors":[{"path":"/data","code":"too_many"}]}');
  END IF;
  FOR k, v IN SELECT * FROM jsonb_each(p_data) LOOP
    IF k !~ '^(records|recent_filters\.[A-Za-z0-9_.:-]{1,60})$' OR jsonb_typeof(v) NOT IN ('object', 'array') OR v IN ('{}'::jsonb, '[]'::jsonb) OR pg_column_size(v) > 16384 THEN
      skipped := skipped + 1; CONTINUE;
    END IF;
    SELECT m.data INTO existing FROM public.user_memory m WHERE m.user_id = a AND m.kind = k;
    IF NOT FOUND THEN
      INSERT INTO public.user_memory (user_id, kind, data) VALUES (a, k, v);
      imported := imported + 1; CONTINUE;
    END IF;
    -- The kind already lives on the server: merge per entry, never overwrite. Entries the server holds win; entries only the
    -- browser copy has are added (confirmed legacy data must survive activity that already created the kind on the server).
    IF k = 'records' AND jsonb_typeof(existing) = 'object' AND jsonb_typeof(v) = 'object' THEN
      merged := jsonb_build_object(
        'pins', public.my_memory_merge_arr(existing -> 'pins', v -> 'pins', 'id', 8),
        'recent', public.my_memory_merge_arr(existing -> 'recent', v -> 'recent', 'id', 50),
        'seen', COALESCE(v -> 'seen', '{}'::jsonb) || COALESCE(existing -> 'seen', '{}'::jsonb));
    ELSIF k LIKE 'recent_filters.%' AND jsonb_typeof(existing) = 'array' AND jsonb_typeof(v) = 'array' THEN
      merged := public.my_memory_merge_arr(existing, v, NULL, 100);
    ELSE
      merged := existing; -- a shape the server does not know: the server copy wins untouched
    END IF;
    IF merged IS DISTINCT FROM existing AND pg_column_size(merged) <= 16384 THEN
      UPDATE public.user_memory SET data = merged, updated_at = now() WHERE user_id = a AND kind = k;
      imported := imported + 1;
    ELSE
      skipped := skipped + 1;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('imported', imported, 'skipped', skipped, 'data', public.my_memory());
END $$;

DO $$
BEGIN
  ALTER FUNCTION my_memory() OWNER TO pmis_definer;
  ALTER FUNCTION my_memory_save(text, jsonb) OWNER TO pmis_definer;
  ALTER FUNCTION my_memory_import(jsonb) OWNER TO pmis_definer;
  ALTER FUNCTION my_memory_merge_arr(jsonb, jsonb, text, integer) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION my_memory(), my_memory_save(text, jsonb), my_memory_import(jsonb), my_memory_merge_arr(jsonb, jsonb, text, integer) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION my_memory(), my_memory_save(text, jsonb), my_memory_import(jsonb), my_memory_merge_arr(jsonb, jsonb, text, integer) TO pmis_definer;
  GRANT SELECT, INSERT, UPDATE, DELETE ON user_memory TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT SELECT ON user_memory TO pmis_app;
    GRANT EXECUTE ON FUNCTION my_memory(), my_memory_save(text, jsonb), my_memory_import(jsonb) TO pmis_app;
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''user_memory''' IN def) = 0 THEN
    IF position('''dash_user_layouts''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    def := replace(def, '''dash_user_layouts''', '''dash_user_layouts'', ''user_memory''');
  END IF;
  EXECUTE def;
END $$;
GRANT SELECT, UPDATE ON public.user_memory TO pmis_reset_owner;
