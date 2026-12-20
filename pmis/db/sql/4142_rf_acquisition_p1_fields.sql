-- RF design and acquisition P1 fields (records review 2026-12-05, docs/plans/2026-12-05-rf-acquisition-p1-fields.md).
-- Additive data seeds; no table, no contract path. Mirror: apps/api/prisma/migrations/4142_rf_acquisition_p1_fields/migration.sql (byte-identical).
-- RF design: frequency/band, antenna detail, TSSR and link-budget files. Acquisition: rent and lease detail, plot area, the contract file, access/utilities.
-- rf_design lists are already Settings lists (056) and the HLD / frequency-license documents exist as document slots.
SELECT set_config('app.region_ids', '*', true);

-- Closed lists as Settings catalogues (every list field reads a catalogue: field-types.test.ts).
INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('Currency', 'Currency', 'العملة', false, 'confirmed', false, 'ISO currency of an amount (LYD, USD, EUR); editable in Settings.'),
  ('PaymentFrequency', 'Payment frequency', 'دورية الدفع', false, 'confirmed', false, 'How often a lease or rent payment falls due; editable in Settings.')
ON CONFLICT (code) DO NOTHING;
INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('Currency', 'LYD', 'LYD', 'دينار ليبي', 10),
  ('Currency', 'USD', 'USD', 'دولار أمريكي', 20),
  ('Currency', 'EUR', 'EUR', 'يورو', 30),
  ('PaymentFrequency', 'Monthly', 'Monthly', 'شهري', 10),
  ('PaymentFrequency', 'Quarterly', 'Quarterly', 'ربع سنوي', 20),
  ('PaymentFrequency', 'Yearly', 'Yearly', 'سنوي', 30)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('rf_design', 'antenna_model',     'Antenna Model',        'موديل الهوائي',      'text',   false, false, false, NULL, false, 'RF design', 210, NULL),
  ('rf_design', 'antenna_vendor',    'Antenna Vendor',       'مورد الهوائي',       'text',   false, false, false, NULL, false, 'RF design', 212, NULL),
  ('rf_design', 'antenna_gain',      'Antenna Gain (dBi)',   'كسب الهوائي (dBi)',  'number', false, false, false, NULL, false, 'RF design', 214, NULL),
  ('rf_design', 'frequency_band',    'Frequency Band',       'النطاق الترددي',     'text',   false, false, false, NULL, false, 'MW',        322, NULL),
  ('rf_design', 'channel',           'Channel',              'القناة',             'text',   false, false, false, NULL, false, 'MW',        324, NULL),
  ('rf_design', 'eirp_dbm',          'EIRP (dBm)',           'القدرة المشعة (dBm)','number', false, false, false, NULL, false, 'MW',        326, NULL),
  ('rf_design', 'tssr_file',         'TSSR File',            'ملف TSSR',           'file',   false, false, false, NULL, false, 'LLD and remark', 425, NULL),
  ('rf_design', 'link_budget_file',  'Link Budget File',     'ملف موازنة الوصلة',  'file',   false, false, false, NULL, false, 'LLD and remark', 426, NULL),
  ('acquisition', 'plot_area_sqm',      'Plot Area (sqm)',      'مساحة الأرض (م2)',    'number', false, false, false, NULL, false, 'Candidate', 35, NULL),
  ('acquisition', 'access_road',        'Access Road',          'طريق وصول',         'yes_no', false, false, false, NULL, false, 'Survey', 75, NULL),
  ('acquisition', 'power_available',    'Power Available',      'كهرباء متوفرة',     'yes_no', false, false, false, NULL, false, 'Survey', 76, NULL),
  ('acquisition', 'rent_amount',        'Rent Amount',          'قيمة الإيجار',      'number', false, false, false, NULL, false, 'Contract and lease', 172, NULL),
  ('acquisition', 'rent_currency',      'Rent Currency',        'عملة الإيجار',      'list',   false, false, false, NULL, false, 'Contract and lease', 174, 'Currency'),
  ('acquisition', 'payment_frequency',  'Payment Frequency',    'دورية الدفع',       'list',   false, false, false, NULL, false, 'Contract and lease', 176, 'PaymentFrequency'),
  ('acquisition', 'deposit',            'Deposit',              'التأمين',           'number', false, false, false, NULL, false, 'Contract and lease', 182, NULL),
  ('acquisition', 'lease_term_months',  'Lease Term (months)',  'مدة الإيجار (أشهر)','number', false, false, false, NULL, false, 'Contract and lease', 184, NULL),
  ('acquisition', 'contract_file',      'Contract / Title Deed','مستند العقد / الملكية', 'file', false, false, false, NULL, false, 'Contract and lease', 186, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

SELECT tpl_sync_all();
