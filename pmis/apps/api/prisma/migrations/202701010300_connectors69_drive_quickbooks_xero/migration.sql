-- 202701010300_connectors69_drive_quickbooks_xero (connectors69 rows 40+46):
-- Google Drive as a document-store destination kind, QuickBooks Online and
-- Xero as native ERP providers. Config/secrets live in the existing
-- ext_integration_settings rows (Settings screen, sealed envelope); this
-- migration only registers the google_drive kind, lets stored_object_meta
-- record the google_drive driver, adds the server-only setting door the
-- document store reads, and widens erp_object_maps to the two providers.
-- Mirror: db/sql/202701010300_connectors69_drive_quickbooks_xero.sql (byte-identical).
SELECT set_config('app.region_ids','*',true);

-- Register the kind in the catalogue 99999980 created: ext_settings_json()
-- and ext_setting_save() read ext_integration_kinds, and the settings kind
-- is a foreign key to it, so a new kind is one INSERT (sort_order 12, after
-- onedrive 11), never a text patch of either door.
INSERT INTO public.ext_integration_kinds (kind, sort_order) VALUES ('google_drive', 12)
ON CONFLICT (kind) DO UPDATE SET sort_order = EXCLUDED.sort_order;

-- stored_object_meta: an encrypted object may now live on Google Drive.
DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint
   WHERE conrelid = 'public.stored_object_meta'::regclass AND contype = 'c'
     AND pg_get_constraintdef(oid) LIKE '%driver%' LOOP
    EXECUTE format('ALTER TABLE public.stored_object_meta DROP CONSTRAINT %I', c.conname);
  END LOOP;
  ALTER TABLE public.stored_object_meta
    ADD CONSTRAINT stored_object_meta_driver_check CHECK (driver IN ('local', 's3', 'google_drive'));
END $$;

-- Server-only door: the document store reads the Drive config + encrypted
-- secret inside a signed-in request (any actor; the secret is decrypted
-- server-side and never returned by an API) or as a signed job.
CREATE OR REPLACE FUNCTION public.google_drive_setting() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: signed-in actor or signed job; internal document-store read only.
BEGIN
  IF public.app_actor() IS NULL
     AND public.app_ctx_get('job_name') NOT IN ('ext_verify', 'google_drive', 'storage_purge', 'malware_rescan', 'integrity') THEN
    RAISE EXCEPTION 'permission denied: the google drive setting is read only inside a signed-in request or signed job'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN (SELECT jsonb_build_object('kind', 'google_drive', 'enabled', public.ext_enabled('google_drive'),
    'config', COALESCE(s.config, '{}'::jsonb), 'secret_enc', s.secret_enc)
  FROM (SELECT 1) one LEFT JOIN public.ext_integration_settings s ON s.kind = 'google_drive');
END $$;

-- erp_object_maps (CON-12): QuickBooks and Xero object maps join the table.
DO $$
BEGIN
  IF to_regclass('public.erp_object_maps') IS NOT NULL THEN
    ALTER TABLE public.erp_object_maps DROP CONSTRAINT IF EXISTS erp_object_maps_provider_check;
    ALTER TABLE public.erp_object_maps ADD CONSTRAINT erp_object_maps_provider_check
      CHECK (provider IN ('dynamics','odoo','netsuite','quickbooks','xero'));
  END IF;
END $$;

DO $$
DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['google_drive_setting()'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['sham_app', 'sham_definer'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
