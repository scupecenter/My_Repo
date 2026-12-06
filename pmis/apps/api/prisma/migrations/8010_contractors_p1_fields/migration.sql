-- Contractors P1 fields (records review 2026-12-05, docs/plans/2026-12-05-contractors-p1-fields.md). Additive data seeds; no table, no contract path.
-- Mirror: apps/api/prisma/migrations/8010_contractors_p1_fields/migration.sql (byte-identical).
-- Contact details, bank/payment details and contract value/currency. Licence numbers and capacity stay out (owner decision D26).
-- company_type/team_type/specialization are already Settings lists (056: CompanyType, TeamType, TeamSpecialization) - nothing to convert.
SELECT set_config('app.region_ids', '*', true);

-- Closed lists as Settings catalogues (every list field reads a catalogue: field-types.test.ts).
INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('Currency', 'Currency', 'العملة', false, 'confirmed', false, 'ISO currency of an amount (LYD, USD, EUR); editable in Settings.')
ON CONFLICT (code) DO NOTHING;
INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('Currency', 'LYD', 'LYD', 'دينار ليبي', 10),
  ('Currency', 'USD', 'USD', 'دولار أمريكي', 20),
  ('Currency', 'EUR', 'EUR', 'يورو', 30)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('contractors', 'contact_email',     'Contact Email',      'البريد الإلكتروني',  'text',   false, false, false, NULL, false, 'Company', 22, NULL),
  ('contractors', 'contact_phone',     'Contact Phone',      'رقم الهاتف',         'text',   false, false, false, NULL, false, 'Company', 24, NULL),
  ('contractors', 'address',           'Address',            'العنوان',            'text',   false, false, false, NULL, false, 'Company', 26, NULL),
  ('contractors', 'contract_value',    'Contract Value',     'قيمة العقد',         'number', false, false, false, NULL, false, 'Contract', 52, NULL),
  ('contractors', 'contract_currency', 'Contract Currency',  'عملة العقد',         'list',   false, false, false, NULL, false, 'Contract', 54, 'Currency'),
  ('contractors', 'bank_name',         'Bank Name',          'اسم المصرف',         'text',   false, false, false, NULL, false, 'Contract', 62, NULL),
  ('contractors', 'bank_account_no',   'Bank Account No.',   'رقم الحساب المصرفي', 'text',   false, false, false, NULL, false, 'Contract', 64, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

SELECT tpl_sync_all();
