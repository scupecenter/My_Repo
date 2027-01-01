-- 202701010300_connectors69_drive_quickbooks_xero (connectors69 rows 40+46):
-- Google Drive as a document-store destination kind, QuickBooks Online and
-- Xero as native ERP providers. Config/secrets live in the existing
-- ext_integration_settings rows (Settings screen, sealed envelope); this
-- migration only registers the google_drive kind, lets stored_object_meta
-- record the google_drive driver, adds the server-only setting door the
-- document store reads, and widens erp_object_maps to the two providers.
-- Mirror: db/sql/202701010300_connectors69_drive_quickbooks_xero.sql (byte-identical).
SELECT set_config('app.region_ids','*',true);

-- The settings-kind CHECK, rebuilt additively: every kind already allowed stays allowed.
DO $$
DECLARE
  old_def text;
  kinds text[] := ARRAY['scim', 'esign', 'erp', 'jira', 'release'];
  c record;
  m text[];
BEGIN
  SELECT pg_get_constraintdef(oid) INTO old_def FROM pg_constraint
   WHERE conrelid = 'public.ext_integration_settings'::regclass AND contype = 'c'
     AND pg_get_constraintdef(oid) LIKE '%scim%' LIMIT 1;
  IF old_def IS NOT NULL THEN
    FOR m IN SELECT regexp_matches(old_def, '''([a-z_]+)''', 'g') LOOP
      IF NOT (m[1] = ANY(kinds)) THEN kinds := kinds || m[1]; END IF;
    END LOOP;
    FOR c IN SELECT conname FROM pg_constraint
     WHERE conrelid = 'public.ext_integration_settings'::regclass AND contype = 'c'
       AND pg_get_constraintdef(oid) LIKE '%scim%' LOOP
      EXECUTE format('ALTER TABLE public.ext_integration_settings DROP CONSTRAINT %I', c.conname);
    END LOOP;
  END IF;
  IF NOT ('google_drive' = ANY(kinds)) THEN kinds := array_append(kinds, 'google_drive'); END IF;
  EXECUTE format('ALTER TABLE public.ext_integration_settings ADD CONSTRAINT ext_integration_settings_kind_check CHECK (kind IN (%s))',
    (SELECT string_agg(quote_literal(k), ', ') FROM unnest(kinds) AS k));
END $$;

-- ext_settings_json(): add ('google_drive', 24) after the known kind entries.
DO $$
DECLARE d text;
BEGIN
  d := pg_get_functiondef('public.ext_settings_json()'::regprocedure);
  IF position('''google_drive''' IN d) = 0 THEN
    IF position('(''onedrive'', 23)' IN d) > 0 THEN
      EXECUTE replace(d, '(''onedrive'', 23)', '(''onedrive'', 23), (''google_drive'', 24)');
    ELSIF position('(''teams'', 6)' IN d) > 0 THEN
      EXECUTE replace(d, '(''teams'', 6)', '(''teams'', 6), (''google_drive'', 24)');
    ELSIF position('(''release'', 5)' IN d) > 0 THEN
      EXECUTE replace(d, '(''release'', 5)', '(''release'', 5), (''google_drive'', 24)');
    ELSE
      RAISE EXCEPTION 'ext_settings_json: no known kind entry to patch';
    END IF;
  END IF;
END $$;

-- ext_setting_save(): accept the google_drive kind (patched from the live definition).
DO $$
DECLARE d text;
BEGIN
  d := pg_get_functiondef('public.ext_setting_save(text,boolean,jsonb,text,boolean,text)'::regprocedure);
  IF position('''google_drive''' IN d) = 0 THEN
    IF position('''scim'', ''esign''' IN d) = 0 THEN
      RAISE EXCEPTION 'ext_setting_save: the kind list to patch was not found';
    END IF;
    EXECUTE replace(d, '''scim'', ''esign''', '''google_drive'', ''scim'', ''esign''');
  END IF;
END $$;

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
    FOREACH r IN ARRAY ARRAY['sham_app', 'sham_definer', 'pmis_app', 'pmis_definer'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
