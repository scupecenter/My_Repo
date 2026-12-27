-- 12423_marketplace_packages (activation quota 4): packages installed from a file in the App
-- Marketplace. Setting marketplace.packages = {items:[...], version:<counter>}; the version is a
-- stored counter incremented on every save (never wall-clock seconds, so two saves inside one
-- second still change the If-Match value); changed only through
-- admin_save_marketplace_packages: admin.settings edit, reason, If-Match, audited as
-- marketplace_packages_update. No code from a package file is ever executed.
-- Mirror: db/sql/12423_marketplace_packages.sql (kept identical).

CREATE OR REPLACE FUNCTION marketplace_packages_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record; v jsonb;
BEGIN
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = 'marketplace.packages';
  v := coalesce(s.value, '{}'::jsonb);
  RETURN jsonb_build_object(
    'items', coalesce(v -> 'items', '[]'::jsonb),
    'version', coalesce((v ->> 'version')::int,
      CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END));
END
$$;

CREATE OR REPLACE FUNCTION admin_save_marketplace_packages(
  p_items jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; v int; after jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN PERFORM public.wf_err('validation_failed'); END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('marketplace.packages', '{"items": []}'::jsonb, 'Activation: packages installed from a file in the App Marketplace. Changed only through admin_save_marketplace_packages.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'marketplace.packages' FOR UPDATE;
  cur := public.marketplace_packages_json();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  UPDATE public.settings SET value = jsonb_build_object('items', p_items, 'version', v + 1),
    updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'marketplace.packages';
  after := public.marketplace_packages_json();
  PERFORM public.log_audit_write('marketplace_packages_update', 'setting', 'marketplace.packages',
    jsonb_build_object('count', jsonb_array_length(coalesce(cur -> 'items', '[]'::jsonb))),
    jsonb_build_object('count', jsonb_array_length(p_items)), btrim(p_reason));
  RETURN after;
END
$$;

-- Package 41: the remote catalog config (marketplace.remote_catalog):
-- enabled flag, https catalog URL and the sealed secret (secret_enc, never
-- returned to the screen; the summary door below is service-only and the
-- audit row records presence only). OFF by default.
CREATE OR REPLACE FUNCTION marketplace_remote_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record; v jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = 'marketplace.remote_catalog';
  v := coalesce(s.value, '{}'::jsonb);
  RETURN jsonb_build_object(
    'enabled', coalesce((v ->> 'enabled')::boolean, false),
    'catalog_url', coalesce(v ->> 'catalog_url', ''),
    'secret_enc', coalesce(v ->> 'secret_enc', ''),
    'version', coalesce((v ->> 'version')::int,
      CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END));
END
$$;

CREATE OR REPLACE FUNCTION admin_save_marketplace_remote(
  p_value jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; v int;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_value IS NULL OR jsonb_typeof(p_value) <> 'object' THEN PERFORM public.wf_err('validation_failed'); END IF;
  IF coalesce((p_value ->> 'enabled')::boolean, false)
     AND coalesce(p_value ->> 'catalog_url', '') NOT LIKE 'https://%' THEN
    PERFORM public.wf_err('validation_failed'); END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('marketplace.remote_catalog', '{"enabled": false, "catalog_url": "", "secret_enc": ""}'::jsonb,
    'Activation: remote App Marketplace catalog. Changed only through admin_save_marketplace_remote.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'marketplace.remote_catalog' FOR UPDATE;
  cur := public.marketplace_remote_json();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  UPDATE public.settings SET value = jsonb_build_object(
      'enabled', coalesce((p_value ->> 'enabled')::boolean, false),
      'catalog_url', coalesce(p_value ->> 'catalog_url', ''),
      'secret_enc', coalesce(p_value ->> 'secret_enc', ''),
      'version', v + 1),
    updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'marketplace.remote_catalog';
  PERFORM public.log_audit_write('marketplace_remote_update', 'setting', 'marketplace.remote_catalog',
    jsonb_build_object('enabled', cur -> 'enabled', 'catalog_url', cur -> 'catalog_url',
      'secret_configured', coalesce(cur ->> 'secret_enc', '') <> ''),
    jsonb_build_object('enabled', coalesce((p_value ->> 'enabled')::boolean, false),
      'catalog_url', coalesce(p_value ->> 'catalog_url', ''),
      'secret_configured', coalesce(p_value ->> 'secret_enc', '') <> ''),
    btrim(p_reason));
  RETURN jsonb_build_object('version', v + 1);
END
$$;


DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['marketplace_packages_json()',
    'admin_save_marketplace_packages(jsonb,text,integer)',
    'marketplace_remote_json()', 'admin_save_marketplace_remote(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;
