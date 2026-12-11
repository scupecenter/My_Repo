-- 10212_paste_names_limit: the cap on names pasted at once in the data intake review queue (DI-10, #952, contract 0.15.10212).
-- Mirror: db/sql/10212_paste_names_limit.sql (kept identical to prisma/migrations/10212_paste_names_limit/migration.sql).
--
-- The paste itself is an explicit user action, so there is no on/off switch: the only setting is the maximum number of names taken from one
-- paste, 10 to 2000, default 500. Names past the cap are dropped and counted as skipped, and the preview tells the person how many were kept
-- and how many were skipped. The setting lives in Settings > Import, next to the other import settings.
-- Doors: imports_paste_names_max_json() (any signed-in user), admin_set_imports_paste_names_max(value, reason, version) (System Admin or a
-- delegate of settings edit for all regions, a reason, If-Match version, strict validation, one audit row imports_paste_names_max_update).
-- Additive: one setting, two functions, no table, no reset-plan change.

SELECT set_config('app.region_ids', '*', true);
GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('imports.paste_names_max',
        '{"max_names": 500}'::jsonb,
        'DI-10 (10212): the maximum number of names taken from one paste in the data intake review queue. Changed only through admin_set_imports_paste_names_max.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_paste_names_max ON settings;
DROP TRIGGER IF EXISTS b_settings_paste_names_max_update ON settings;
DROP TRIGGER IF EXISTS b_settings_paste_names_max_delete ON settings;
CREATE TRIGGER b_settings_paste_names_max BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'imports.paste_names_max') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_paste_names_max_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'imports.paste_names_max' OR NEW.key = 'imports.paste_names_max') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_paste_names_max_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'imports.paste_names_max') EXECUTE FUNCTION settings_guarded_keys();

-- strict = the write door (a bad value is a 422), lenient = the reader (a bad value reads as the default).
CREATE OR REPLACE FUNCTION imports_paste_names_max_normalize(p jsonb, p_strict boolean) RETURNS integer
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN
    IF p_strict THEN PERFORM public.wfe_err1('/', 'invalid', 'The paste-names limit must be an object.'); END IF;
    RETURN 500;
  END IF;
  IF p_strict THEN
    IF EXISTS (SELECT 1 FROM jsonb_object_keys(p) key WHERE key <> 'max_names') THEN
      PERFORM public.wfe_err1('/', 'unknown_field', 'Unknown keys: only max_names is accepted.');
    END IF;
  END IF;
  IF jsonb_typeof(p -> 'max_names') = 'number' AND (p ->> 'max_names')::numeric = trunc((p ->> 'max_names')::numeric)
     AND (p ->> 'max_names')::numeric BETWEEN 10 AND 2000 THEN
    RETURN (p ->> 'max_names')::int;
  ELSIF p_strict THEN
    PERFORM public.wfe_err1('/max_names', 'invalid', 'max_names is a whole number from 10 to 2000.');
  END IF;
  RETURN 500;
END $$;

CREATE OR REPLACE FUNCTION imports_paste_names_max_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'imports.paste_names_max';
  RETURN jsonb_build_object(
    'max_names', public.imports_paste_names_max_normalize(s.value, false),
    'default_max_names', 500,
    'min', 10,
    'max', 2000,
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('imports.paste_names_max'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_set_imports_paste_names_max(p_value integer, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur integer; nxt integer;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_value IS NULL OR p_value < 10 OR p_value > 2000 THEN
    PERFORM public.wfe_err1('/max_names', 'invalid', 'max_names is a whole number from 10 to 2000.');
  END IF;
  nxt := p_value;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('imports.paste_names_max', '{"max_names": 500}'::jsonb, 'DI-10 (10212): the maximum number of names taken from one paste in the data intake review queue. Changed only through admin_set_imports_paste_names_max.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'imports.paste_names_max' FOR UPDATE;
  cur := public.imports_paste_names_max_normalize((SELECT value FROM public.settings WHERE key = 'imports.paste_names_max'), false);
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('imports.paste_names_max') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF cur = nxt THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This is already the paste-names limit.'));
  END IF;
  UPDATE public.settings SET value = jsonb_build_object('max_names', nxt), updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'imports.paste_names_max';
  PERFORM public.log_audit_write('imports_paste_names_max_update', 'setting', 'imports.paste_names_max',
    jsonb_build_object('max_names', cur), jsonb_build_object('max_names', nxt), btrim(p_reason));
  RETURN public.imports_paste_names_max_json();
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['imports_paste_names_max_normalize(jsonb,boolean)', 'imports_paste_names_max_json()', 'admin_set_imports_paste_names_max(integer,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION imports_paste_names_max_json() TO pmis_app;
    GRANT EXECUTE ON FUNCTION admin_set_imports_paste_names_max(integer, text, integer) TO pmis_app;
    REVOKE ALL ON FUNCTION imports_paste_names_max_normalize(jsonb, boolean) FROM pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('imports_paste_names_max_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'imports.paste_names_max', 'read', 'imports_paste_names_max_json', 'write', 'admin_set_imports_paste_names_max', 'audit', jsonb_build_array('imports_paste_names_max_update')),
        'DI-10: the cap on names pasted at once in the data intake review queue, edited from Settings > Import (migration 10212).');
