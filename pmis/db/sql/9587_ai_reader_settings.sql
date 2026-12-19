-- ---------------------------------------------------------------------------------------------------------------------
-- 9587_ai_reader_settings: the per-call record cap of the AI multi-record path, kept in Settings (ai.reader).
-- Mirror: db/sql/9587_ai_reader_settings.sql (kept identical to prisma/migrations/9587_ai_reader_settings/migration.sql). Stacked on 1843.
-- One value: max_records - the most records one list/open/aggregate call may touch. It lives only here;
-- no default cap is hardcoded anywhere in code. A change through admin_set_ai_reader takes effect on the next call.
-- Managed by a System Admin through admin_set_ai_reader (reason, If-Match version, audit row ai_reader_update). No new permission key.
-- ---------------------------------------------------------------------------------------------------------------------
SELECT set_config('app.region_ids', '*', true);

INSERT INTO settings (key, value, description, updated_at)
VALUES ('ai.reader', '{"max_records": 20}'::jsonb,
        'AI reader (9587): the per-call record cap of the multi-record path. Changed only through admin_set_ai_reader.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_ai_reader ON settings;
DROP TRIGGER IF EXISTS b_settings_ai_reader_update ON settings;
DROP TRIGGER IF EXISTS b_settings_ai_reader_delete ON settings;
CREATE TRIGGER b_settings_ai_reader BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'ai.reader') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_ai_reader_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'ai.reader' OR NEW.key = 'ai.reader') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_ai_reader_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'ai.reader') EXECUTE FUNCTION settings_guarded_keys();

-- The parsed value: a well-formed max_records (1..10000) or NULL when unset or malformed.
CREATE OR REPLACE FUNCTION ai_reader_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; m integer;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'ai.reader';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' OR jsonb_typeof(v -> 'max_records') <> 'number' THEN
    RETURN 'null'::jsonb;
  END IF;
  m := (v ->> 'max_records')::integer;
  IF m < 1 OR m > 10000 THEN RETURN 'null'::jsonb; END IF;
  RETURN jsonb_build_object('max_records', m, 'platform', coalesce(v -> 'platform', '{"enabled": false}'::jsonb));
END $$;

-- The cap one call reads, on every call: a signed-in person or a signed job. NULL means not configured.
CREATE OR REPLACE FUNCTION ai_reader_max_records() RETURNS integer
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule: a signed-in person or a signed job
  RETURN (public.ai_reader_cfg() ->> 'max_records')::integer;
END $$;

CREATE OR REPLACE FUNCTION ai_reader_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; c jsonb := public.ai_reader_cfg();
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  SELECT * INTO s FROM public.settings WHERE key = 'ai.reader';
  RETURN jsonb_build_object('max_records', c -> 'max_records', 'platform', c -> 'platform',
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('ai.reader'), 'can_edit', true);
END $$;

CREATE OR REPLACE FUNCTION admin_set_ai_reader(p_max_records integer, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_max_records IS NULL OR p_max_records < 1 OR p_max_records > 10000 THEN
    PERFORM public.wfe_err1('/max_records', 'invalid', 'A whole number from 1 to 10000.');
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('ai.reader', '{"max_records": 20}'::jsonb,
          'AI reader (9587): the per-call record cap of the multi-record path. Changed only through admin_set_ai_reader.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'ai.reader' FOR UPDATE;
  cur := public.ai_reader_state();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF (cur ->> 'max_records')::integer = p_max_records THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This is already the record cap in force.')); END IF;
  UPDATE public.settings SET value = value || jsonb_build_object('max_records', p_max_records), updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'ai.reader';
  res := public.ai_reader_state();
  PERFORM public.log_audit_write('ai_reader_update', 'setting', 'ai.reader', cur -> 'max_records', res -> 'max_records', btrim(p_reason));
  RETURN res;
END $$;

-- AI platform settings (AI-01/AI-02/AI-12/SYS/SEC): ai.reader.platform, every switch OFF by default.
-- One audited door (admin, reason, If-Match version); the cap door above preserves the platform object.
CREATE OR REPLACE FUNCTION admin_set_ai_platform(p_platform jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_platform IS NULL OR jsonb_typeof(p_platform) <> 'object'
     OR jsonb_typeof(p_platform -> 'enabled') <> 'boolean' THEN
    PERFORM public.wfe_err1('/platform', 'invalid', 'The AI platform settings are one object with an enabled boolean (all switches off by default).');
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('ai.reader', '{"max_records": 20, "platform": {"enabled": false}}'::jsonb,
          'AI reader (9587): the per-call record cap of the multi-record path. Changed only through admin_set_ai_reader.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'ai.reader' FOR UPDATE;
  cur := public.ai_reader_state();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF cur -> 'platform' = p_platform THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the AI platform settings.')); END IF;
  UPDATE public.settings SET value = value || jsonb_build_object('platform', p_platform),
    updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'ai.reader';
  res := public.ai_reader_state();
  PERFORM public.log_audit_write('ai_platform_update', 'setting', 'ai.reader.platform', cur -> 'platform', res -> 'platform', btrim(p_reason));
  RETURN res;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ai_reader_cfg()', 'ai_reader_max_records()', 'ai_reader_state()', 'admin_set_ai_reader(integer,text,integer)', 'admin_set_ai_platform(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION ai_reader_cfg(), ai_reader_max_records(), ai_reader_state(), admin_set_ai_reader(integer, text, integer), admin_set_ai_platform(jsonb, text, integer) TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('ai_reader_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'ai.reader',
          'read', jsonb_build_array('ai_reader_max_records'), 'write', jsonb_build_array('admin_set_ai_reader'), 'audit', jsonb_build_array('ai_reader_update')),
        'AI reader cap (migration 9587): seeded at 20 records per call; the multi-record path reads it on every call, so a change takes effect without a deploy.');
