-- 0920: the product name in the identity (Settings > Identity), used by the browser tab title and the app manifest (contract 0.15.920).
--
-- WHY. The browser tab said "GSDN Workspace" on every page and the installed-app manifest carried its own copy of the name. The name is now one
-- organization setting that a System Admin (or an all-regions delegate of `settings` edit) edits in Settings > Identity; the tab shows
-- "<page> | <product name>" and the manifest name and short_name come from the same setting. Default: Telecom Site Delivery Workspace.
--
-- WHAT THIS ADDS.
--   1. The setting ui.product_name = {"name": "Telecom Site Delivery Workspace"}, guarded by settings_guarded_keys (0072): it changes only through
--      admin_set_ui_product_name.
--   2. ui_product_name_public(): the read door. It needs no session (the sign-in page tab and the manifest are read before sign-in) and returns only
--      {name, is_default, version}: an organization label, nothing about people.
--   3. admin_set_ui_product_name(p_name, p_reason, p_version): the write door. System Admin or an all-regions delegate of `settings` edit, a reason of
--      3+ characters, If-Match on the setting version (precondition_failed), a name of 2 to 60 characters without control characters (422 wfe_err1),
--      invalid_transition when nothing changes. One audit row ui_product_name_update with before and after.
--
-- Function rules: SECURITY DEFINER, search_path = pg_catalog, public, pg_temp, EXECUTE revoked from PUBLIC; owned by pmis_definer. pmis_app gets
-- both functions. No new table. Additive: nothing changes until an admin edits the name.

SELECT set_config('app.region_ids', '*', true);

GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('ui.product_name', '{"name": "Telecom Site Delivery Workspace"}'::jsonb,
        '0920: the product name shown in the browser tab title and the app manifest {name}. Changed only through admin_set_ui_product_name.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_ui_product_name ON settings;
DROP TRIGGER IF EXISTS b_settings_ui_product_name_update ON settings;
DROP TRIGGER IF EXISTS b_settings_ui_product_name_delete ON settings;
CREATE TRIGGER b_settings_ui_product_name BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'ui.product_name') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_ui_product_name_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'ui.product_name' OR NEW.key = 'ui.product_name') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_ui_product_name_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'ui.product_name') EXECUTE FUNCTION settings_guarded_keys();

CREATE OR REPLACE FUNCTION ui_product_name_public() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; n text; d constant text := 'Telecom Site Delivery Workspace';
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'ui.product_name';
  n := btrim(coalesce(v ->> 'name', ''));
  IF n = '' THEN n := d; END IF;
  RETURN jsonb_build_object('name', n, 'is_default', n = d, 'version', public.settings_etag('ui.product_name'));
END $$;

CREATE OR REPLACE FUNCTION admin_set_ui_product_name(p_name text, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; n text := btrim(coalesce(p_name, ''));
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  -- System Admin, or a delegate of settings edit for all regions (the name applies to everyone)
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF char_length(n) < 2 OR char_length(n) > 60 THEN PERFORM public.wfe_err1('/name', 'invalid', 'The product name must be 2 to 60 characters.'); END IF;
  IF n ~ '[[:cntrl:]]' THEN PERFORM public.wfe_err1('/name', 'invalid', 'The product name cannot contain control characters.'); END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('ui.product_name', '{"name": "Telecom Site Delivery Workspace"}'::jsonb,
          '0920: the product name shown in the browser tab title and the app manifest {name}. Changed only through admin_set_ui_product_name.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'ui.product_name' FOR UPDATE;
  cur := public.ui_product_name_public();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF (cur ->> 'name') = n THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This is already the product name.'));
  END IF;
  UPDATE public.settings SET value = jsonb_build_object('name', n), updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'ui.product_name';
  res := public.ui_product_name_public();
  PERFORM public.log_audit_write('ui_product_name_update', 'setting', 'ui.product_name',
    jsonb_build_object('name', cur -> 'name'), jsonb_build_object('name', res -> 'name'), btrim(p_reason));
  RETURN res;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ui_product_name_public()', 'admin_set_ui_product_name(text,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION ui_product_name_public(), admin_set_ui_product_name(text, text, integer) TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('ui_identity_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'ui.product_name', 'default', 'Telecom Site Delivery Workspace', 'read', 'ui_product_name_public', 'write', 'admin_set_ui_product_name', 'audit', jsonb_build_array('ui_product_name_update')),
        'The product name of the browser tab title and the app manifest is one editable identity setting (migration 0920).');
