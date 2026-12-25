-- 999729: the identity setting ui.product_name carries the display-name
-- default 'Sham ALM' (Asset Lifecycle Management) as its value and as the
-- default of the read door ui_product_name_public(). The display name is an
-- editable setting (Settings > Identity); it is independent of the internal
-- code identifier and of the visible UI design, and an admin may set any
-- name through admin_set_ui_product_name.
--
-- HOW. The setting is guarded by settings_guarded_keys (0072): it changes only
-- through admin_set_ui_product_name. A migration is not an admin, so this
-- migration drops the three guards, updates the value, then recreates the
-- guards verbatim (same names, same WHEN clauses, same function). Only a row
-- still carrying the earlier default 'Sham EPM' is updated; a custom value an
-- admin set is kept exactly as it is. The settings registry default is
-- updated the same way, from the earlier default only; a custom registry
-- default is kept exactly as it is. ui_product_name_public() is recreated
-- with the new display-name default; its owner, grants and the write door
-- admin_set_ui_product_name are unchanged. One audit row records the
-- application. Numbered 999729 (six digits) so lexical migration order runs
-- it after 9730_product_name_default and before the 9997 policy sweep and
-- the 9998 definer patch, which stay final. The applied migration 9730 and
-- its mirror are not edited. 999728 was proposed for this rename but is
-- taken by om_readiness_sla (open PR #4465), so 999729 is used instead.
-- Mirror: db/sql/999729_product_name_alm_default.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

DROP TRIGGER IF EXISTS b_settings_ui_product_name ON settings;
DROP TRIGGER IF EXISTS b_settings_ui_product_name_update ON settings;
DROP TRIGGER IF EXISTS b_settings_ui_product_name_delete ON settings;

UPDATE settings SET value = '{"name": "Sham ALM"}'::jsonb, updated_at = now()
 WHERE key = 'ui.product_name' AND value ->> 'name' = 'Sham EPM';

CREATE TRIGGER b_settings_ui_product_name BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'ui.product_name') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_ui_product_name_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'ui.product_name' OR NEW.key = 'ui.product_name') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_ui_product_name_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'ui.product_name') EXECUTE FUNCTION settings_guarded_keys();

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
      AND default_value ->> 'name' = 'Sham EPM';
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('ui_identity_applied', 'workflow', NULL,
        jsonb_build_object('migration', 999729, 'setting', 'ui.product_name', 'default', 'Sham ALM', 'read', 'ui_product_name_public', 'write', 'admin_set_ui_product_name', 'audit', jsonb_build_array('ui_product_name_update')),
        'Identity setting ui.product_name: display-name default Sham ALM applied (migration 999729). A custom value an admin set is kept.');
