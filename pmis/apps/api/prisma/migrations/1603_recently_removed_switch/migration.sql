-- 1603_recently_removed_switch: the OFF-by-default switch of the "Recently removed" index (WH-29 item A; contract 0.15.1603).
-- Mirror: db/sql/1603_recently_removed_switch.sql (kept identical to prisma/migrations/1603_recently_removed_switch/migration.sql).
--
--   1. Setting recently_removed {version, enabled}, OFF by default: the index (0.15.1515) reads nothing and the page
--      offers the enable control until a System Admin turns it on. Read by every signed-in user
--      (recently_removed_json); written only through admin_set_recently_removed (System Admin or an all-regions
--      delegate of admin.settings, a reason, If-Match, audited) - the shape of admin_save_export_skip_notify (1514).
--   2. The guarded-key triggers of 0072 learn the key recently_removed: direct writes to the row are refused.
-- No new table, column, RLS or role. The index itself stays derived and read-only. Grants: EXECUTE to pmis_app on the
-- reader and the door below only (settings-door rule).

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The setting recently_removed and its door
-- ---------------------------------------------------------------------------------------------------------------------
INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('recently_removed', '{"version":0,"enabled":false}'::jsonb, 'Whether the read-only Recently removed index of retired or deactivated admin objects is listed on Settings > Registers > Recycle bin (migration 1603).', NULL, now())
  ON CONFLICT (key) DO NOTHING;

-- GET /settings/recently-removed: {enabled, version, can_edit, items}
CREATE OR REPLACE FUNCTION recently_removed_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'recently removed: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'recently_removed';
  RETURN jsonb_build_object('enabled', coalesce((s.value ->> 'enabled')::boolean, false), 'version', coalesce((s.value ->> 'version')::integer, 0),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

-- PUT /settings/recently-removed. p_body = {enabled: boolean} (closed).
CREATE OR REPLACE FUNCTION admin_set_recently_removed(p_body jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; k text; v integer;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'An object.')));
  END IF;
  FOR k IN SELECT jsonb_object_keys(p_body) LOOP
    IF k NOT IN ('enabled') THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/' || k, 'unknown_key', 'Unknown key.'))); END IF;
  END LOOP;
  IF jsonb_typeof(p_body -> 'enabled') IS DISTINCT FROM 'boolean' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/enabled', 'required', 'true or false.')));
  END IF;
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
    VALUES ('recently_removed', '{"version":0,"enabled":false}'::jsonb, 'Whether the read-only Recently removed index of retired or deactivated admin objects is listed on Settings > Registers > Recycle bin (migration 1603).', NULL, now())
    ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'recently_removed' FOR UPDATE;
  cur := public.recently_removed_json();
  v := (cur ->> 'version')::integer;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  UPDATE public.settings SET value = jsonb_build_object('version', v + 1, 'enabled', (p_body ->> 'enabled')::boolean), updated_by = public.app_actor(), updated_at = clock_timestamp()
  WHERE key = 'recently_removed';
  res := public.recently_removed_json();
  PERFORM public.log_audit_write('recently_removed_update', 'setting', 'recently_removed', cur - 'version' - 'can_edit', res - 'version' - 'can_edit', btrim(p_reason));
  RETURN res;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The guarded-key triggers of 0072 learn recently_removed
-- ---------------------------------------------------------------------------------------------------------------------
CREATE TRIGGER b_settings_recrem_insert BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'recently_removed') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_recrem_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'recently_removed' OR NEW.key = 'recently_removed') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_recrem_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'recently_removed') EXECUTE FUNCTION settings_guarded_keys();

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. The audit row
-- ---------------------------------------------------------------------------------------------------------------------
INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('recently_removed_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'recently_removed'),
        'The OFF-by-default switch of the Recently removed index (migration 1603, contract 0.15.1603).');

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Rights
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'recently_removed_json()', 'admin_set_recently_removed(jsonb,text,integer)'
  ] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY[
      'recently_removed_json()', 'admin_set_recently_removed(jsonb,text,integer)'
    ] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;
