-- 9524: m124, copy a record to other sites. One migration with two parts (it replaces the earlier 1415 and 1416 drafts; nothing of them was ever applied).
-- Part A: the Settings limit registers.copy_max_sites. Part B: reg_mark_copied, the link to the source record.
-- Grants: the three new functions are owned by pmis_definer, closed to PUBLIC, and executable by sham_app only (no grant to pmis_app).
-- Mirror: db/sql/9524_registers_copy_to_sites.sql (kept byte-identical to prisma/migrations/9524_registers_copy_to_sites/migration.sql).

-- 9524 (m124, copy a record to other sites), part A: the setting registers.copy_max_sites in Settings, Registers.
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
  VALUES ('registers.copy_max_sites', '25'::jsonb, 'The most sites one Copy to sites request may name (9524).', now())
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

-- 9524 (m124, copy a record to other sites), part B: reg_mark_copied(new record, source record, request id, reason).
-- WHY. A copy is made by the register's own create path (reg_save_record, as the caller), so rights, entry-holder rule, locks, scope, numbering checks and the
-- create audit all apply per copy. That function refuses data keys the register does not define, so the link to the source (`copied_from`, kept in the record
-- data, no new table: spec PR 1471) is written here, right after the create, by the same caller, on the record that caller just created.
-- Decisions (Instinct as tech lead, not owner answers): copied_from in the data, one extra audit row per copy (`register_record_copy`). Additive.
-- No permission, RLS, lock or workflow change: the function writes only `data.copied_from` of a record the caller created in this transaction family
-- (created_by = caller, version 1, state entry, no link yet), and only when the caller can see the source record.
CREATE OR REPLACE FUNCTION reg_mark_copied(p_new uuid, p_source uuid, p_request uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); n public.register_records%ROWTYPE; s public.register_records%ROWTYPE; link jsonb;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO n FROM public.register_records WHERE id = p_new FOR UPDATE;
  IF NOT FOUND OR n.created_by IS DISTINCT FROM actor OR n.version_no <> 1 OR n.state <> 'entry' OR n.data ? 'copied_from' THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The record does not exist or is not visible to you.'));
  END IF;
  SELECT * INTO s FROM public.register_records WHERE id = p_source;
  IF NOT FOUND OR s.register_key <> n.register_key OR NOT public.app_region_check(s.region_id) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The record does not exist or is not visible to you.'));
  END IF;
  link := jsonb_build_object('source_id', s.id, 'source_entity_id', s.entity_id, 'source_site_id', s.site_id, 'request_id', p_request, 'copied_at', clock_timestamp());
  UPDATE public.register_records SET data = data || jsonb_build_object('copied_from', link) WHERE id = p_new;
  PERFORM public.reg_audit('register_record_copy', p_new, NULL, jsonb_build_object('copied_from', link), nullif(btrim(coalesce(p_reason, '')), ''));
  RETURN link;
END $$;

DO $$
DECLARE f record;
BEGIN
  FOR f IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'public' AND p.proname = ANY (ARRAY['registers_copy_cap_json', 'admin_set_registers_copy_cap', 'reg_mark_copied'])
  LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f.sig);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f.sig);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f.sig);
    END IF;
  END LOOP;
END $$;
