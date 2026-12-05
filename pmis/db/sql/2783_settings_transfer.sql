-- 2783_settings_transfer (contract 0.15.2783, settings review item 24): the settings bundle, export and import between environments.
-- Mirror: db/sql/2783_settings_transfer.sql (kept identical to prisma/migrations/2783_settings_transfer/migration.sql).
--
-- Why: an environment tuned in test moves to production without re-clicking every settings screen. The bundle is one JSON document:
--   {"kind": "pmis-settings-bundle", "version": 1, "exported_at": <time>, "settings": [{"key": ..., "value": ...}, ...]} (keys ordered).
-- Permission key `settings.transfer`: System Admin only, no delegation and no new role (the key is never seeded into a profile, a
-- delegation or the module catalogue, so nothing can grant it). Every door requires the actor to be a System Admin acting without
-- delegation; anyone else gets delegate_forbidden.
-- Excluded (never exported, never imported, values never echoed): the sign-in, MFA and Security-tab keys: security.*, require_mfa,
-- login.* and session.*. settings_transfer_excluded(key) holds the list in one place, so export, preview and import agree.
-- The import is a preview first and then a reason with an explicit confirm. The writes run inside the audited definer door
-- (app_in_admin_path is true there, so the guarded keys' triggers accept them), one audit row per written key
-- (settings_transfer_import) with the value before and after. A key the target has never seen is added; an equal value is left
-- alone. The bundle is validated before anything is written and the door runs in one transaction, so an error changes nothing.
-- Functions, owner pmis_definer, PUBLIC revoked, EXECUTE to pmis_definer; the three doors also to pmis_app:
--   1. settings_transfer_excluded(key): the denylist, immutable.
--   2. settings_transfer_diff(bundle): the shared validation and diff (validation_failed names the path); per key a status of
--      unchanged, changed, added or excluded, with the value before and after (neither is shown for an excluded key).
--   3. settings_transfer_export_json(): the bundle of every settings row minus the excluded ones.
--   4. settings_transfer_preview_json(bundle): the diff, nothing written.
--   5. admin_import_settings(bundle, reason, confirm): System Admin, a reason, confirm true; writes the changed and added keys in
--      key order, one audit row each, and returns the diff with the applied statuses.

-- 1. The denylist, in one place ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION settings_transfer_excluded(p_key text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT p_key = 'require_mfa'
      OR p_key LIKE 'security.%'
      OR p_key LIKE 'login.%'
      OR p_key LIKE 'session.%'
$$;

-- 2. The shared validation and diff -----------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION settings_transfer_diff(p_bundle jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE errs jsonb := '[]'::jsonb; entries jsonb; item jsonb; i int := 0; seen text[] := ARRAY[]::text[]; k text;
  items jsonb := '[]'::jsonb; cur record; status_ text; n_unchanged int := 0; n_changed int := 0; n_added int := 0; n_excluded int := 0;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'settings transfer: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_bundle IS NULL OR jsonb_typeof(p_bundle) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'A settings bundle object.')));
  END IF;
  IF p_bundle ->> 'kind' IS DISTINCT FROM 'pmis-settings-bundle' THEN
    errs := errs || public.reg_err_item('/kind', 'invalid', 'Not a settings bundle (kind pmis-settings-bundle).');
  END IF;
  IF coalesce(p_bundle ->> 'version', '') <> '1' THEN
    errs := errs || public.reg_err_item('/version', 'invalid', 'Bundle version 1.');
  END IF;
  entries := p_bundle -> 'settings';
  IF jsonb_typeof(entries) IS DISTINCT FROM 'array' OR jsonb_array_length(entries) > 500 THEN
    errs := errs || public.reg_err_item('/settings', 'invalid', 'A list of at most 500 entries.');
    entries := '[]'::jsonb;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  FOR item IN SELECT * FROM jsonb_array_elements(entries) LOOP
    k := item ->> 'key';
    IF jsonb_typeof(item) IS DISTINCT FROM 'object' OR k IS NULL OR k !~ '^[a-z][a-z0-9_.]{1,79}$' THEN
      errs := errs || public.reg_err_item('/settings/' || i || '/key', 'invalid', 'A lower-case setting key.');
    ELSIF k = ANY (seen) THEN
      errs := errs || public.reg_err_item('/settings/' || i || '/key', 'duplicate', 'Listed twice.');
    ELSIF NOT (item ? 'value') THEN
      errs := errs || public.reg_err_item('/settings/' || i || '/value', 'required', 'The value.');
    ELSE
      seen := seen || k;
    END IF;
    i := i + 1;
  END LOOP;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  i := 0;
  FOR item IN SELECT * FROM jsonb_array_elements(entries) LOOP
    k := item ->> 'key';
    IF public.settings_transfer_excluded(k) THEN
      status_ := 'excluded'; n_excluded := n_excluded + 1;
      items := items || jsonb_build_array(jsonb_build_object('key', k, 'status', status_));
    ELSE
      SELECT s.value INTO cur FROM public.settings s WHERE s.key = k;
      IF NOT FOUND THEN
        status_ := 'added'; n_added := n_added + 1;
        items := items || jsonb_build_array(jsonb_build_object('key', k, 'status', status_, 'before', NULL::jsonb, 'after', item -> 'value'));
      ELSIF cur.value = item -> 'value' THEN
        status_ := 'unchanged'; n_unchanged := n_unchanged + 1;
        items := items || jsonb_build_array(jsonb_build_object('key', k, 'status', status_, 'before', cur.value, 'after', item -> 'value'));
      ELSE
        status_ := 'changed'; n_changed := n_changed + 1;
        items := items || jsonb_build_array(jsonb_build_object('key', k, 'status', status_, 'before', cur.value, 'after', item -> 'value'));
      END IF;
    END IF;
    i := i + 1;
  END LOOP;
  RETURN jsonb_build_object('items', items,
    'counts', jsonb_build_object('unchanged', n_unchanged, 'changed', n_changed, 'added', n_added, 'excluded', n_excluded));
END
$$;

-- 3. The export -------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION settings_transfer_export_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'settings transfer: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.app_actor_is_system_admin() THEN
    PERFORM public.wf_err('delegate_forbidden', jsonb_build_object('detail', 'Only a System Admin acting without delegation may export the settings.'));
  END IF;
  RETURN jsonb_build_object('kind', 'pmis-settings-bundle', 'version', 1, 'exported_at', now(),
    'settings', coalesce((SELECT jsonb_agg(jsonb_build_object('key', s.key, 'value', s.value) ORDER BY s.key)
                          FROM public.settings s WHERE NOT public.settings_transfer_excluded(s.key)), '[]'::jsonb));
END
$$;

-- 4. The preview ------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION settings_transfer_preview_json(p_bundle jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN
    PERFORM public.wf_err('delegate_forbidden', jsonb_build_object('detail', 'Only a System Admin acting without delegation may preview a settings import.'));
  END IF;
  RETURN public.settings_transfer_diff(p_bundle);
END
$$;

-- 5. The import -------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION admin_import_settings(p_bundle jsonb, p_reason text, p_confirm boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE diff jsonb; item jsonb; applied int := 0; actor uuid := public.app_actor();
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'settings transfer: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.app_actor_is_system_admin() THEN
    PERFORM public.wf_err('delegate_forbidden', jsonb_build_object('detail', 'Only a System Admin acting without delegation may import the settings.'));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF coalesce(p_confirm, false) IS NOT true THEN PERFORM public.wf_err('confirm_required', jsonb_build_object('detail', 'Preview the bundle, then confirm the import.')); END IF;
  diff := public.settings_transfer_diff(p_bundle);
  FOR item IN SELECT e.value FROM jsonb_array_elements(diff -> 'items') e ORDER BY e.value ->> 'key' LOOP
    IF item ->> 'status' = 'added' THEN
      INSERT INTO public.settings (key, value, updated_by, updated_at) VALUES (item ->> 'key', item -> 'after', actor, clock_timestamp());
      PERFORM public.log_audit_write('settings_transfer_import', 'setting', item ->> 'key', NULL, item -> 'after', btrim(p_reason));
      applied := applied + 1;
    ELSIF item ->> 'status' = 'changed' THEN
      UPDATE public.settings SET value = item -> 'after', updated_by = actor, updated_at = clock_timestamp() WHERE key = item ->> 'key';
      PERFORM public.log_audit_write('settings_transfer_import', 'setting', item ->> 'key', item -> 'before', item -> 'after', btrim(p_reason));
      applied := applied + 1;
    END IF;
  END LOOP;
  RETURN diff || jsonb_build_object('applied', applied);
END
$$;

-- 6. Ownership and rights ---------------------------------------------------------------------------------------------------
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'settings_transfer_excluded(text)', 'settings_transfer_diff(jsonb)', 'settings_transfer_export_json()',
    'settings_transfer_preview_json(jsonb)', 'admin_import_settings(jsonb,text,boolean)'
  ] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['settings_transfer_export_json()', 'settings_transfer_preview_json(jsonb)', 'admin_import_settings(jsonb,text,boolean)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;
