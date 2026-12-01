-- 1415 (m124, copy a record to other sites): the setting registers.copy_max_sites in Settings, Registers.
-- The most sites one "Copy to sites" request may name (default 25, range 1 to 100). Decision (Instinct as tech lead, spec PR 1471): a cap from Settings, default 25.
-- Same rule as imports.async_rows (0075): every signed-in user reads; a System Admin or an all-regions delegate of settings edit changes it, with a reason and
-- If-Match, audited as registers_copy_cap_update with before and after. The key is guarded against direct writes (settings_guarded_keys, 0072).
-- No permission, RLS, lock or workflow change.
CREATE OR REPLACE FUNCTION registers_copy_cap_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; v int;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'registers.copy_max_sites';
  BEGIN v := (s.value #>> '{}')::int; EXCEPTION WHEN others THEN v := NULL; END;
  IF v IS NULL OR v < 1 OR v > 100 THEN v := 25; END IF;
  RETURN jsonb_build_object('max_sites', v, 'default_max_sites', 25, 'min', 1, 'max', 100,
    'updated_at', s.updated_at, 'updated_by', s.updated_by, 'version', public.settings_etag('registers.copy_max_sites'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_set_registers_copy_cap(p_max integer, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; pre integer;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_max IS NULL OR p_max < 1 OR p_max > 100 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/max_sites', 'out_of_range', 'A whole number from 1 to 100.')));
  END IF;
  pre := public.settings_etag('registers.copy_max_sites');  -- read before the default row is created, so the first change checks the tag the screen was shown (0)
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('registers.copy_max_sites', '25'::jsonb, 'The most sites one Copy to sites request may name (1415).', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'registers.copy_max_sites' FOR UPDATE;
  cur := public.registers_copy_cap_json();
  IF p_version IS NOT NULL AND p_version <> pre THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF (cur ->> 'max_sites')::int = p_max THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The limit is already ' || p_max || ' sites.'));
  END IF;
  UPDATE public.settings SET value = to_jsonb(p_max), updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'registers.copy_max_sites';
  res := public.registers_copy_cap_json();
  PERFORM public.log_audit_write('registers_copy_cap_update', 'setting', 'registers.copy_max_sites',
    jsonb_build_object('max_sites', cur -> 'max_sites', 'updated_at', cur -> 'updated_at', 'updated_by', cur -> 'updated_by'),
    jsonb_build_object('max_sites', res -> 'max_sites', 'updated_at', res -> 'updated_at', 'updated_by', res -> 'updated_by'), btrim(p_reason));
  RETURN res;
END $$;

DROP TRIGGER IF EXISTS b_settings_copy_cap ON settings;
DROP TRIGGER IF EXISTS b_settings_copy_cap_update ON settings;
DROP TRIGGER IF EXISTS b_settings_copy_cap_delete ON settings;
CREATE TRIGGER b_settings_copy_cap BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'registers.copy_max_sites') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_copy_cap_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'registers.copy_max_sites' OR NEW.key = 'registers.copy_max_sites') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_copy_cap_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'registers.copy_max_sites') EXECUTE FUNCTION settings_guarded_keys();

DO $$
DECLARE f record;
BEGIN
  FOR f IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'public' AND p.proname = ANY (ARRAY['registers_copy_cap_json', 'admin_set_registers_copy_cap'])
  LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f.sig);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f.sig);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f.sig);
    END IF;
  END LOOP;
END $$;
