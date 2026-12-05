-- 1419_register_inline_list_catalogues (audit B3): the register fields whose list options sat inline as JSON move to
-- list catalogues, managed in Settings > Registers > Lists (the Register columns screen assigns a field its
-- catalogue; it never edited inline options). One additive migration, no table, no permission change:
--   1. Six critical catalogues with fixed codes (0849's guard extended): ContractStatus (contractors.contract_status),
--      PermitStream (permits_hse.permit_stream), ExecutionMode (dismantle.execution_mode), Delivery
--      (procurement.delivery - the same idea as the execution mode, one value wider: TE Vendor), YesMarker
--      (change_control.withdrawn, as_built.part_not_applicable) and ApprovalMarker (change_control.approval). The
--      codes drive validation and posting logic, so they are fixed; labels, order and colour are managed in the screen.
--   2. The seven fields point at their catalogue (list_catalogue) and drop the inline options. Stored record values
--      already are the codes, so no record data changes; reg_clean_data validates a list field against its catalogue
--      first (0056), exactly where it read the inline options before.
-- Mirror: db/sql/1419_register_inline_list_catalogues.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('ContractStatus',  'Contract status',  'حالة العقد',    true, 'confirmed', false, 'The status of a contractor contract. The codes are fixed (contractor availability reads them); labels, order and colour are managed here.'),
  ('PermitStream',    'Permit stream',    'مسار التصريح',  true, 'confirmed', false, 'The stream of a permit. The codes are fixed (the permit-type stream checks read them); labels, order and colour are managed here.'),
  ('ExecutionMode',   'Execution mode',   'طريقة التنفيذ', true, 'confirmed', false, 'How a dismantle part is executed. The codes are fixed (the execution logic branches on them); labels, order and colour are managed here.'),
  ('Delivery',        'Delivery method',  'طريقة التنفيذ', true, 'confirmed', false, 'How a procurement order is delivered. The codes are fixed (the procurement checks read them); labels, order and colour are managed here.'),
  ('YesMarker',       'Yes marker',       'علامة نعم',     true, 'confirmed', false, 'A yes-only marker (a withdrawn change, a not-applicable as-built part). The code is fixed (the logic reads it); the label is managed here.'),
  ('ApprovalMarker',  'Approval marker',  'علامة الاعتماد', true, 'confirmed', false, 'The approved marker of a change. The code is fixed (the change-control logic writes and reads it); the label is managed here.')
ON CONFLICT (code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order)
SELECT v.cat, v.code, v.en, v.ar, v.ord * 10
FROM (VALUES
  ('ContractStatus', 'Active',     'Active',     'نشط',          1),
  ('ContractStatus', 'Suspended',  'Suspended',  'موقوف',        2),
  ('ContractStatus', 'Terminated', 'Terminated', 'منهى',         3),
  ('ContractStatus', 'Expired',    'Expired',    'منتهي',        4),
  ('PermitStream', 'CW',  'Civil Works (CW)',        'الأعمال المدنية (CW)',  1),
  ('PermitStream', 'TE',  'Installation (TE)',       'التركيب (TE)',          2),
  ('PermitStream', 'ACQ', 'Acquisition / RF & Design', 'الاستحواذ / التصميم', 3),
  ('PermitStream', 'OM',  'O&M',                     'التشغيل والصيانة',      4),
  ('ExecutionMode', 'Outsourced', 'Outsourced', 'بمقاول خارجي', 1),
  ('ExecutionMode', 'In-House',   'In-House',   'بفريق داخلي',  2),
  ('Delivery', 'Outsourced', 'Outsourced', 'بمقاول خارجي',       1),
  ('Delivery', 'In-House',   'In-House',   'بفريق داخلي',        2),
  ('Delivery', 'TE Vendor',  'TE Vendor',  'مورّد التركيب (TE)', 3),
  ('YesMarker', 'Yes', 'Yes', 'نعم', 1),
  ('ApprovalMarker', 'Approved', 'Approved', 'معتمد', 1)
) AS v(cat, code, en, ar, ord)
ON CONFLICT (catalogue_code, code) DO NOTHING;

-- The fields read their catalogue now; the inline options are gone. Stored record values already are the codes, and
-- the catalogue holds exactly them, so every existing record stays valid.
UPDATE register_fields SET list_catalogue = 'ContractStatus', options = NULL WHERE register_key = 'contractors' AND code = 'contract_status';
UPDATE register_fields SET list_catalogue = 'PermitStream', options = NULL WHERE register_key = 'permits_hse' AND code = 'permit_stream';
UPDATE register_fields SET list_catalogue = 'ExecutionMode', options = NULL WHERE register_key = 'dismantle' AND code = 'execution_mode';
UPDATE register_fields SET list_catalogue = 'Delivery', options = NULL WHERE register_key = 'procurement' AND code = 'delivery';
UPDATE register_fields SET list_catalogue = 'YesMarker', options = NULL WHERE register_key = 'change_control' AND code = 'withdrawn';
UPDATE register_fields SET list_catalogue = 'YesMarker', options = NULL WHERE register_key = 'as_built' AND code = 'part_not_applicable';
UPDATE register_fields SET list_catalogue = 'ApprovalMarker', options = NULL WHERE register_key = 'change_control' AND code = 'approval';

-- The codes and the active flag of these lists are fixed, like SiteStatus and AbsenceKind (0849): the contract
-- availability, permit-stream checks, execution and procurement logic and the change/as-built markers read the
-- codes. Labels, order and colour stay editable in Settings > Registers > Lists. Migrations may write them
-- (app_is_seeding). The WHEN list also names the two RMA lists of 1418 (audit B2): both migrations recreate
-- these triggers, so each carries the full list and the merge order of the two does not matter.
DROP TRIGGER IF EXISTS a_fixed_codes_guard_ins_upd ON list_values;
CREATE TRIGGER a_fixed_codes_guard_ins_upd BEFORE INSERT OR UPDATE ON list_values FOR EACH ROW
  WHEN (NEW.catalogue_code IN ('SiteStatus', 'AbsenceKind', 'ContractStatus', 'PermitStream', 'ExecutionMode', 'Delivery', 'YesMarker', 'ApprovalMarker', 'WhSupplierReturnStatus', 'WhQuarantineExitKind')) EXECUTE FUNCTION fixed_codes_list_guard();
DROP TRIGGER IF EXISTS a_fixed_codes_guard_del ON list_values;
CREATE TRIGGER a_fixed_codes_guard_del BEFORE DELETE ON list_values FOR EACH ROW
  WHEN (OLD.catalogue_code IN ('SiteStatus', 'AbsenceKind', 'ContractStatus', 'PermitStream', 'ExecutionMode', 'Delivery', 'YesMarker', 'ApprovalMarker', 'WhSupplierReturnStatus', 'WhQuarantineExitKind')) EXECUTE FUNCTION fixed_codes_list_guard();
