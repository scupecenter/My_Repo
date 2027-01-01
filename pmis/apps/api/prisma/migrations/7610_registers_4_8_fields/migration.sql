-- 7610_registers_4_8_fields: the remaining registers 4-8 fields (contract 0.15.7610). Additive data seeds only; no table, no grant,
-- no permission or role change; nothing recorded changes and nothing is deleted. Every field is optional, so existing records stay valid,
-- and every statement is idempotent (ON CONFLICT DO NOTHING, a row only when its register exists).
-- Mirror: db/sql/7610_registers_4_8_fields.sql (kept identical to prisma/migrations/7610_registers_4_8_fields/migration.sql).
--
-- Built here (the parts the P1 field rounds left out):
--   as_built.installed_serials / serials_count / serials_verified      serial numbers per installed item, with count and verification
--   car_dispatcher.booking_site_id (site picker)                        typed site next to the old text site_id (vehicle_id is already a link, 1088)
--   contractors.contract_scope_list                                     the contract scopes as a pick list next to the comma text (validated in 0060)
--   contractors.licence_no / licence_issue_date / licence_expiry /
--     licence_file / crew_capacity / equipment_capacity /
--     monthly_capacity                                                  licence and capacity on the register itself
--   financial_advances.currency_code / exchange_rate / amount_lyd /
--     settlement_due_date / ageing_bucket                               FX next to the LYD amounts, and ageing of an open advance
--   quality.linked_register / linked_record_id                          typed link target next to the free-text linked_record
--   rf_design.per_sector_azimuths / per_sector_tilts /
--     per_sector_heights                                                per-sector design values next to the summary azimuths/tilt
--   risks.risk_appetite / appetite_threshold / appetite_owner           risk appetite, its threshold and its owner
-- Already on main and not repeated here (verified, covered by the test): risks.affected_site_list (1087, multi_site picker),
-- deliverables.task_code/gate_code table links (1089), car_dispatcher.vehicle_id register link (1088), and the procurement
-- pr_no/po_wo_no duplicate-number warning (duplicate-numbers.ts, warn only).
SELECT set_config('app.region_ids', '*', true);

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order)
SELECT v.register_key, v.code, v.label_en, v.label_ar, v.field_type, false, false, false, v.options, v.in_list,
       coalesce((SELECT f.section FROM register_fields f WHERE f.register_key = v.register_key ORDER BY f.sort_order DESC, f.code DESC LIMIT 1), 'Details'),
       coalesce((SELECT max(f.sort_order) FROM register_fields f WHERE f.register_key = v.register_key), 0) + v.step
  FROM (VALUES
  ('as_built', 'installed_serials', 'Installed serial numbers', 'الأرقام التسلسلية المركبة', 'long_text', NULL::jsonb, false, 5),
  ('as_built', 'serials_count', 'Serial numbers count', 'عدد الأرقام التسلسلية', 'number', NULL::jsonb, false, 10),
  ('as_built', 'serials_verified', 'Serial numbers verified', 'تم التحقق من الأرقام التسلسلية', 'yes_no', NULL::jsonb, false, 15),
  ('car_dispatcher', 'booking_site_id', 'Booking site (picker)', 'موقع الحجز (اختيار)', 'site', NULL::jsonb, false, 5),
  ('contractors', 'licence_no', 'Licence number', 'رقم الترخيص', 'text', NULL::jsonb, true, 5),
  ('contractors', 'licence_issue_date', 'Licence issue date', 'تاريخ إصدار الترخيص', 'date', NULL::jsonb, false, 10),
  ('contractors', 'licence_expiry', 'Licence expiry', 'انتهاء الترخيص', 'date', NULL::jsonb, true, 15),
  ('contractors', 'licence_file', 'Licence document', 'وثيقة الترخيص', 'file', NULL::jsonb, false, 20),
  ('contractors', 'crew_capacity', 'Crew capacity', 'طاقة الطواقم', 'number', NULL::jsonb, false, 25),
  ('contractors', 'equipment_capacity', 'Equipment capacity', 'طاقة المعدات', 'number', NULL::jsonb, false, 30),
  ('contractors', 'monthly_capacity', 'Monthly capacity (sites)', 'الطاقة الشهرية (مواقع)', 'number', NULL::jsonb, false, 35),
  ('financial_advances', 'currency_code', 'Currency', 'العملة', 'list', '["LYD", "USD", "EUR"]'::jsonb, false, 5),
  ('financial_advances', 'exchange_rate', 'Exchange rate to LYD', 'سعر الصرف إلى الدينار', 'number', NULL::jsonb, false, 10),
  ('financial_advances', 'amount_lyd', 'Amount in LYD', 'المبلغ بالدينار', 'number', NULL::jsonb, false, 15),
  ('financial_advances', 'settlement_due_date', 'Settlement due date', 'تاريخ استحقاق التسوية', 'date', NULL::jsonb, true, 20),
  ('financial_advances', 'ageing_bucket', 'Ageing', 'التقادم', 'list', '["0-30 days", "31-60 days", "61-90 days", "Over 90 days"]'::jsonb, true, 25),
  ('quality', 'linked_register', 'Linked register', 'السجل المرتبط', 'list', '["issues", "risks", "snags", "acceptance_tests", "deliverables", "change_control"]'::jsonb, false, 5),
  ('quality', 'linked_record_id', 'Linked record (id)', 'السجل المرتبط (معرف)', 'text', NULL::jsonb, false, 10),
  ('rf_design', 'per_sector_azimuths', 'Azimuths per sector', 'السمت لكل قطاع', 'long_text', NULL::jsonb, false, 5),
  ('rf_design', 'per_sector_tilts', 'Tilts per sector (M/E)', 'الميل لكل قطاع', 'long_text', NULL::jsonb, false, 10),
  ('rf_design', 'per_sector_heights', 'Heights per sector (m)', 'الارتفاع لكل قطاع (م)', 'long_text', NULL::jsonb, false, 15),
  ('risks', 'risk_appetite', 'Risk appetite', 'شهية المخاطرة', 'list', '["Averse", "Minimal", "Cautious", "Open", "Hungry"]'::jsonb, true, 5),
  ('risks', 'appetite_threshold', 'Appetite threshold (score)', 'حد شهية المخاطرة (درجة)', 'number', NULL::jsonb, false, 10),
  ('risks', 'appetite_owner', 'Appetite owner', 'مالك شهية المخاطرة', 'user', NULL::jsonb, false, 15)
) v(register_key, code, label_en, label_ar, field_type, options, in_list, step)
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.register_key)
ON CONFLICT (register_key, code) DO NOTHING;

-- The contract scopes as a pick list: the options are the order scopes of the team / scope match settings (the same catalogue the
-- comma text is validated against in 0060), so the list follows Settings instead of a frozen copy.
INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order)
SELECT 'contractors', 'contract_scope_list', 'Contract scopes (list)', 'نطاقات العقد (قائمة)', 'list', false, false, false,
       (SELECT coalesce(jsonb_agg(s.scope ORDER BY s.scope), '[]'::jsonb) FROM team_scope_match_scopes s),
       false,
       coalesce((SELECT f.section FROM register_fields f WHERE f.register_key = 'contractors' ORDER BY f.sort_order DESC, f.code DESC LIMIT 1), 'Contract'),
       coalesce((SELECT max(f.sort_order) FROM register_fields f WHERE f.register_key = 'contractors'), 0) + 5
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = 'contractors')
ON CONFLICT (register_key, code) DO NOTHING;

SELECT tpl_sync_all();
