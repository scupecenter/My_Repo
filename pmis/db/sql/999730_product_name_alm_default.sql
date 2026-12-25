-- 999730: the identity setting ui.product_name carries the display-name
-- default 'Sham ALM' (Asset Lifecycle Management) as its value and as the
-- default of the read door ui_product_name_public(). The display name is an
-- editable setting (Settings > Identity); it is independent of the internal
-- code identifier and of the visible UI design, and an admin may set any
-- name through admin_set_ui_product_name.
--
-- HOW. Only a row still carrying a previous default ('Sham EPM', 'Sham PMIS'
-- or 'Telecom Site Delivery Workspace') is updated; a custom value an admin
-- set is kept exactly as it is. The settings registry default is updated
-- from the same previous defaults; a custom registry default is kept
-- exactly as it is. No guard trigger is dropped: the guarded-keys trigger
-- (settings_guarded_keys) admits the migration role through
-- app_in_admin_path(), so the guards stay in place and keep refusing the
-- application role. ui_product_name_public() is recreated with the new
-- default; its owner, grants and the write door admin_set_ui_product_name
-- are unchanged. One audit row records the application. Numbered 999730
-- (six digits, verified free on main, in the reservation registry and in
-- every open pull request) so lexical migration order runs it after 9730.
-- Mirror: db/sql/999730_product_name_alm_default.sql (kept byte-identical
-- with apps/api/prisma/migrations/999730_product_name_alm_default).

SELECT set_config('app.region_ids', '*', true);

UPDATE settings SET value = '{"name": "Sham ALM"}'::jsonb, updated_at = now()
 WHERE key = 'ui.product_name'
   AND value ->> 'name' IN ('Sham EPM', 'Sham PMIS', 'Telecom Site Delivery Workspace');

CREATE OR REPLACE FUNCTION ui_product_name_public() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; n text; d constant text := 'Sham ALM';
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'ui.product_name';
  n := btrim(coalesce(v ->> 'name', ''));
  IF n = '' THEN n := d; END IF;
  RETURN jsonb_build_object('name', n, 'is_default', n = d, 'version', public.settings_etag('ui.product_name'));
END $$;

DO $$
BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    UPDATE public.settings_registry
    SET default_value = '{"name": "Sham ALM"}'::jsonb, updated_at = now()
    WHERE key = 'ui.product_name'
      AND default_value ->> 'name' IN ('Sham EPM', 'Sham PMIS', 'Telecom Site Delivery Workspace');
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('ui_identity_applied', 'workflow', NULL,
        jsonb_build_object('migration', 999730, 'setting', 'ui.product_name', 'default', 'Sham ALM', 'read', 'ui_product_name_public', 'write', 'admin_set_ui_product_name', 'audit', jsonb_build_array('ui_product_name_update')),
        'Identity setting ui.product_name: display-name default Sham ALM applied (migration 999730). A custom value an admin set is kept.');
