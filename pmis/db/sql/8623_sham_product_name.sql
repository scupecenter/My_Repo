-- 8623: rename the product to "Sham PMIS" (contract 0.15.8623). The identity setting ui.product_name (0920) gets the new name as its value
-- and as the default of the read door ui_product_name_public().
--
-- HOW. The setting is guarded by settings_guarded_keys (0072): it changes only through admin_set_ui_product_name. A migration is not an
-- admin, so this migration drops the three guards, updates the value, then recreates the guards verbatim (same names, same WHEN clauses,
-- same function). A custom name an admin already set is kept: only the old default "Telecom Site Delivery Workspace" becomes "Sham PMIS".
-- ui_product_name_public() is recreated with the new default; its owner, grants and the write door admin_set_ui_product_name are unchanged.
-- One audit row records the rename.

SELECT set_config('app.region_ids', '*', true);

DROP TRIGGER IF EXISTS b_settings_ui_product_name ON settings;
DROP TRIGGER IF EXISTS b_settings_ui_product_name_update ON settings;
DROP TRIGGER IF EXISTS b_settings_ui_product_name_delete ON settings;

UPDATE settings SET value = '{"name": "Sham PMIS"}'::jsonb, updated_at = now()
 WHERE key = 'ui.product_name' AND value ->> 'name' = 'Telecom Site Delivery Workspace';

CREATE TRIGGER b_settings_ui_product_name BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'ui.product_name') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_ui_product_name_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'ui.product_name' OR NEW.key = 'ui.product_name') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_ui_product_name_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'ui.product_name') EXECUTE FUNCTION settings_guarded_keys();

CREATE OR REPLACE FUNCTION ui_product_name_public() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; n text; d constant text := 'Sham PMIS';
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'ui.product_name';
  n := btrim(coalesce(v ->> 'name', ''));
  IF n = '' THEN n := d; END IF;
  RETURN jsonb_build_object('name', n, 'is_default', n = d, 'version', public.settings_etag('ui.product_name'));
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('ui_identity_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'ui.product_name', 'default', 'Sham PMIS', 'read', 'ui_product_name_public', 'write', 'admin_set_ui_product_name', 'audit', jsonb_build_array('ui_product_name_update')),
        'The product was renamed to Sham PMIS: the identity setting value and its default (migration 8623). A custom name an admin set is kept.');
