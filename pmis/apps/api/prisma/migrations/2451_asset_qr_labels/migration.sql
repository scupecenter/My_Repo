-- 2451_asset_qr_labels (N-128): the Asset QR labels module switch. Mirror: db/sql/2450_asset_qr_labels.sql (kept identical to
-- prisma/migrations/2451_asset_qr_labels/migration.sql).
--
-- WHAT. One guarded setting, `asset_labels.module` = {"enabled": false}: the printable QR labels, scan-to-open and count-by-scanning
-- for warehouse items, serials and equipment records (spec docs/spec/2450-asset-qr-labels.md). OFF by default; while OFF every screen
-- and endpoint behaves exactly as before. The labels themselves are drawn in the browser (like the site QR sheet); nothing here stores codes.
-- SETTING DOORS. Read by every signed-in user through asset_labels_module_json(); changed only through admin_set_asset_labels_module
-- (System Admin or a delegate of `settings` edit for all regions, reason, If-Match, audited), the rule of templates.change_notice (0366).
-- Additive: no table, no record, no permission or grant changes.

INSERT INTO settings (key, value, description, updated_at)
VALUES ('asset_labels.module', '{"enabled": false}'::jsonb,
        'N-128: printable QR labels, scan-to-open and count-by-scanning for warehouse items, serials and equipment records (module switch, default OFF).', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION asset_labels_module_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; en boolean;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'asset_labels.module';
  BEGIN en := (s.value ->> 'enabled')::boolean; EXCEPTION WHEN others THEN en := NULL; END;
  RETURN jsonb_build_object('enabled', coalesce(en, false),
    'updated_at', s.updated_at, 'updated_by', s.updated_by, 'version', public.settings_etag('asset_labels.module'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_set_asset_labels_module(p_enabled boolean, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_enabled IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/enabled', 'required', 'Yes or no.')));
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('asset_labels.module', '{"enabled": false}'::jsonb, 'N-128: printable QR labels, scan-to-open and count-by-scanning (module switch, default OFF).', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'asset_labels.module' FOR UPDATE;
  cur := public.asset_labels_module_json();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF (cur ->> 'enabled')::boolean = p_enabled THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These values are already set.'));
  END IF;
  UPDATE public.settings SET value = jsonb_build_object('enabled', p_enabled), updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'asset_labels.module';
  res := public.asset_labels_module_json();
  PERFORM public.log_audit_write('asset_labels_module_update', 'setting', 'asset_labels.module',
    jsonb_build_object('enabled', cur -> 'enabled'), jsonb_build_object('enabled', res -> 'enabled'), btrim(p_reason));
  RETURN res;
END $$;

DROP TRIGGER IF EXISTS b_settings_asset_labels ON settings;
DROP TRIGGER IF EXISTS b_settings_asset_labels_update ON settings;
DROP TRIGGER IF EXISTS b_settings_asset_labels_delete ON settings;
CREATE TRIGGER b_settings_asset_labels BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'asset_labels.module') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_asset_labels_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'asset_labels.module' OR NEW.key = 'asset_labels.module') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_asset_labels_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'asset_labels.module') EXECUTE FUNCTION settings_guarded_keys();

GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['asset_labels_module_json()', 'admin_set_asset_labels_module(boolean, text, integer)'] LOOP
    EXECUTE 'ALTER FUNCTION ' || f || ' OWNER TO pmis_definer';
    EXECUTE 'REVOKE ALL ON FUNCTION ' || f || ' FROM PUBLIC';
    EXECUTE 'GRANT EXECUTE ON FUNCTION ' || f || ' TO pmis_definer';
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN EXECUTE 'GRANT EXECUTE ON FUNCTION ' || f || ' TO pmis_app'; END IF;
  END LOOP;
END $$;
