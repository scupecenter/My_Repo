-- 9545 (contract 0.15.9545): the setting warehouse.inbound (3240) joins the guarded settings. Before, its row could be written directly by any path that can write
-- settings; now an INSERT, UPDATE or DELETE of that key passes settings_guarded_keys() like warehouse.lots (3822) and imports.merge (935): it changes only
-- through its audited function (admin_set_wh_inbound). Additive, no table, no permission key, no change of any function. Three triggers on settings (not on
-- register_records), so the register save trigger budget is not touched. Idempotent.
DROP TRIGGER IF EXISTS b_settings_wh_inbound ON settings;
DROP TRIGGER IF EXISTS b_settings_wh_inbound_update ON settings;
DROP TRIGGER IF EXISTS b_settings_wh_inbound_delete ON settings;
CREATE TRIGGER b_settings_wh_inbound BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'warehouse.inbound') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_wh_inbound_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'warehouse.inbound' OR NEW.key = 'warehouse.inbound') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_wh_inbound_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'warehouse.inbound') EXECUTE FUNCTION settings_guarded_keys();
