-- 1418_wh_rma_exit_lists (audit B2): the supplier-return statuses and the quarantine-exit kinds become critical lists
-- with fixed system codes, like SiteStatus and AbsenceKind (0849). One additive migration, no table, no permission change:
--   1. WhSupplierReturnStatus (sent, replaced, credited, rejected, closed) and WhQuarantineExitKind (repaired, written_off,
--      returned_to_supplier) seed the values the database CHECKs and the web hardcoded.
--   2. fixed_codes_list_guard now covers them: the codes and the active flag are fixed (the codes drive the posting logic:
--      the RMA state machine 0412 and the quarantine-exit posting 0066); labels, order and colour are managed in
--      Settings > Registers > Lists. The CHECKs stay: they enforce exactly the fixed codes.
-- Mirror: db/sql/1418_wh_rma_exit_lists.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('WhSupplierReturnStatus', 'Supplier return status', 'حالة المرتجع إلى المورّد', true, 'confirmed', false, 'The status of a supplier return (RMA). The codes are fixed (they drive the return state machine); labels, order and colour are managed here.'),
  ('WhQuarantineExitKind',   'Quarantine exit kind',   'نوع مخرج الحجر',        true, 'confirmed', false, 'The kind of a quarantine exit. The codes are fixed (they drive the stock posting); labels, order and colour are managed here.')
ON CONFLICT (code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order)
SELECT v.cat, v.code, v.en, v.ar, v.ord * 10
FROM (VALUES
  ('WhSupplierReturnStatus', 'sent',      'Sent',     'أُرسل',              1),
  ('WhSupplierReturnStatus', 'replaced',  'Replaced', 'استُبدل',             2),
  ('WhSupplierReturnStatus', 'credited',  'Credited', 'أُصدر إشعار دائن',    3),
  ('WhSupplierReturnStatus', 'rejected',  'Rejected', 'رُفض',                4),
  ('WhSupplierReturnStatus', 'closed',    'Closed',   'مغلق',               5),
  ('WhQuarantineExitKind', 'repaired',              'Repaired back to stock (quarantine to available)', 'أُصلح وعاد إلى المخزون (من الحجر إلى المتاح)', 1),
  ('WhQuarantineExitKind', 'written_off',           'Written off (quarantine to gone)',                 'شُطب (من الحجر إلى الإتلاف)',                 2),
  ('WhQuarantineExitKind', 'returned_to_supplier',  'Returned to supplier (DN to the vendor)',          'أُعيد إلى المورّد (إذن تسليم إلى المورّد)',   3)
) AS v(cat, code, en, ar, ord)
ON CONFLICT (catalogue_code, code) DO NOTHING;

-- The codes and the active flag of these two lists are fixed, like SiteStatus and AbsenceKind (0849): the RMA state
-- machine (0412) and the quarantine-exit posting (0066) read the codes. Labels, order and colour stay editable in
-- Settings > Registers > Lists. Migrations may write them (app_is_seeding). The WHEN list also names the six fixed register lists of 1419
-- (audit B3): both migrations recreate these triggers, so each carries the full list and the merge order of the two
-- does not matter.
DROP TRIGGER IF EXISTS a_fixed_codes_guard_ins_upd ON list_values;
CREATE TRIGGER a_fixed_codes_guard_ins_upd BEFORE INSERT OR UPDATE ON list_values FOR EACH ROW
  WHEN (NEW.catalogue_code IN ('SiteStatus', 'AbsenceKind', 'WhSupplierReturnStatus', 'WhQuarantineExitKind', 'ContractStatus', 'PermitStream', 'ExecutionMode', 'Delivery', 'YesMarker', 'ApprovalMarker')) EXECUTE FUNCTION fixed_codes_list_guard();
DROP TRIGGER IF EXISTS a_fixed_codes_guard_del ON list_values;
CREATE TRIGGER a_fixed_codes_guard_del BEFORE DELETE ON list_values FOR EACH ROW
  WHEN (OLD.catalogue_code IN ('SiteStatus', 'AbsenceKind', 'WhSupplierReturnStatus', 'WhQuarantineExitKind', 'ContractStatus', 'PermitStream', 'ExecutionMode', 'Delivery', 'YesMarker', 'ApprovalMarker')) EXECUTE FUNCTION fixed_codes_list_guard();
