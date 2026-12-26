-- 999688_product_name_alm_default: the identity setting ui.product_name carries
-- the visible display-name default 'Telecom Asset Lifecycle Management (ALM) Platform',
-- never the internal code identifier. The former defaults ('Sham ALM',
-- 'Sham EPM', 'Sham PMIS', 'Telecom Site Delivery Workspace') are read as
-- the new default; a custom value an admin set is kept exactly as it is.
-- No trigger is dropped: the guarded stored row is never rewritten here,
-- ui_product_name_public() maps a former default to the visible name on read and
-- reports is_default for it, and the settings registry default is updated
-- from a former seed only. The write door admin_set_ui_product_name, its
-- owner and grants are unchanged. One audit row records the application.
-- Mirror: db/sql/999688_product_name_alm_default.sql (kept byte-identical).
-- 999688 verified free on main ab8e521fad8e, in
-- docs/reference/migration-reservations.md and among recent open carriers;
-- sorts after 9639 (settings registry) and before the 9997 policy sweep and
-- the 9998 definer patch, so both stay final. Additive and safe to repeat.

SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION ui_product_name_public() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; n text; d constant text := 'Telecom Asset Lifecycle Management (ALM) Platform';
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'ui.product_name';
  n := btrim(coalesce(v ->> 'name', ''));
  IF n = '' OR n IN ('Sham ALM', 'Sham EPM', 'Sham PMIS', 'Telecom Site Delivery Workspace') THEN n := d; END IF;
  RETURN jsonb_build_object('name', n, 'is_default', n = d, 'version', public.settings_etag('ui.product_name'));
END $$;

DO $$
BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    UPDATE public.settings_registry
    SET default_value = '{"name": "Telecom Asset Lifecycle Management (ALM) Platform"}'::jsonb, updated_at = now()
    WHERE key = 'ui.product_name'
      AND default_value ->> 'name' IN ('Sham ALM', 'Sham EPM', 'Sham PMIS', 'Telecom Site Delivery Workspace');
  END IF;
END $$;

-- FORCE row-level security on the identity tables this migration touches,
-- where RLS is already enabled, so the table owner is bound by the same
-- policies (9979 pattern; a table without RLS is left untouched).
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT c.relname
      FROM pg_class c
      JOIN pg_namespace ns ON ns.oid = c.relnamespace
     WHERE ns.nspname = 'public'
       AND c.relname IN ('settings', 'settings_registry')
       AND c.relkind IN ('r', 'p')
       AND c.relrowsecurity
       AND NOT c.relforcerowsecurity
  LOOP
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', r.relname);
  END LOOP;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('ui_identity_applied', 'workflow', NULL,
        jsonb_build_object('migration', 999688, 'setting', 'ui.product_name', 'default', 'Telecom Asset Lifecycle Management (ALM) Platform', 'expansion', 'Asset Lifecycle Management (ALM)', 'read', 'ui_product_name_public', 'write', 'admin_set_ui_product_name', 'audit', jsonb_build_array('ui_product_name_update')),
        'Identity setting ui.product_name: visible display-name default is Telecom Asset Lifecycle Management (ALM) Platform, migration 999688. A custom value an admin set is kept.');
