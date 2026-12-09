-- Invoices, contract BOQ, warranty/DLP and tools & equipment P1 fields (records review 2026-12-05,
-- docs/plans/2026-12-05-commercial-p1-fields.md). Additive data seeds; no table, no contract path.
-- Mirror: apps/api/prisma/migrations/4144_commercial_p1_fields/migration.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

-- Closed lists as Settings catalogues (every list field reads a catalogue: field-types.test.ts).
INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('Currency', 'Currency', 'العملة', false, 'confirmed', false, 'ISO currency of an amount (LYD, USD, EUR); editable in Settings.'),
  ('PaymentMethod', 'Payment method', 'طريقة الدفع', false, 'pending', true, 'How an invoice is paid; open until the owner fixes the values in Settings.')
ON CONFLICT (code) DO NOTHING;
INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('Currency', 'LYD', 'LYD', 'دينار ليبي', 10),
  ('Currency', 'USD', 'USD', 'دولار أمريكي', 20),
  ('Currency', 'EUR', 'EUR', 'يورو', 30),
  ('PaymentMethod', 'Bank transfer', 'Bank transfer', 'تحويل مصرفي', 10),
  ('PaymentMethod', 'Cheque', 'Cheque', 'شيك', 20),
  ('PaymentMethod', 'Cash', 'Cash', 'نقدا', 30)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('BoqLineStatus', 'BOQ line status', 'حالة بند المقايسة', false, 'pending', true, 'Contract BOQ line status (records review P1); open until the owner fixes the values in Settings (Q95).')
ON CONFLICT (code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('BoqLineStatus', 'Active', 'Active', 'نشط', 10),
  ('BoqLineStatus', 'Amended', 'Amended', 'معدّل', 20),
  ('BoqLineStatus', 'Closed', 'Closed', 'مغلق', 30),
  ('BoqLineStatus', 'Cancelled', 'Cancelled', 'ملغي', 40)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('invoices', 'currency',        'Currency',           'العملة',             'list',   false, false, false, NULL, false, 'Amount', 82, 'Currency'),
  ('invoices', 'vat_amount',      'VAT / Tax Amount',   'قيمة الضريبة',       'number', false, false, false, NULL, false, 'Amount', 84, NULL),
  ('invoices', 'vat_rate',        'VAT / Tax Rate (%)', 'نسبة الضريبة (%)',   'number', false, false, false, NULL, false, 'Amount', 86, NULL),
  ('invoices', 'payment_method',  'Payment Method',     'طريقة الدفع',        'list',   false, false, false, NULL, false, 'Payment', 112, 'PaymentMethod'),
  ('invoices', 'paid_amount',     'Paid Amount',        'المبلغ المدفوع',     'number', false, false, false, NULL, false, 'Payment', 114, NULL),
  ('invoices', 'approver',        'Approved By',        'المعتمد',            'user',   false, false, false, NULL, false, 'Payment', 116, NULL),
  ('invoices', 'approval_date',   'Approval Date',      'تاريخ الاعتماد',     'date',   false, true,  false, NULL, false, 'Payment', 118, NULL),
  ('contract_boq', 'currency',        'Currency',          'العملة',           'list',      false, false, false, NULL, false, 'Contract', 62, 'Currency'),
  ('contract_boq', 'effective_date',  'Effective Date',    'تاريخ السريان',    'date',      false, true,  false, NULL, false, 'Contract', 64, NULL),
  ('contract_boq', 'revision_no',     'Revision No.',      'رقم المراجعة',     'text',      false, false, false, NULL, false, 'Line', 25, NULL),
  ('contract_boq', 'line_status',     'Line Status',       'حالة البند',       'list_code', false, false, false, NULL, true,  'Line', 26, 'BoqLineStatus'),
  ('contract_boq', 'line_total',      'Line Total',        'إجمالي البند',     'number',    false, false, false, NULL, true,  'Quantity', 92, NULL),
  ('contract_boq', 'measured_qty',    'Measured Quantity', 'الكمية المنفذة',   'number',    false, false, false, NULL, false, 'Quantity', 94, NULL),
  ('warranty_dlp', 'dlp_start_date',        'DLP Start',            'بداية فترة العيوب',  'date',   false, true,  false, NULL, false, 'Period', 45, NULL),
  ('warranty_dlp', 'dlp_end_date',          'DLP End',              'نهاية فترة العيوب',  'date',   false, false, false, NULL, false, 'Period', 47, NULL),
  ('warranty_dlp', 'claim_amount',          'Claim Amount',         'قيمة المطالبة',      'number', false, false, false, NULL, false, 'Claim', 92, NULL),
  ('warranty_dlp', 'claim_currency',        'Claim Currency',       'عملة المطالبة',      'list',   false, false, false, NULL, false, 'Claim', 94, 'Currency'),
  ('warranty_dlp', 'retention_amount',      'Retention Amount',     'قيمة المحتجز',       'number', false, false, false, NULL, false, 'Claim', 102, NULL),
  ('warranty_dlp', 'retention_release_date','Retention Release Date','تاريخ إفراج المحتجز','date',  false, false, false, NULL, false, 'Claim', 104, NULL),
  ('warranty_dlp', 'reminder_date',         'Reminder Date',        'تاريخ التذكير',      'date',   false, false, false, NULL, false, 'Claim', 106, NULL),
  ('tools_equipment', 'purchase_date',       'Purchase Date',       'تاريخ الشراء',        'date',   false, true,  false, NULL, false, 'Equipment', 35, NULL),
  ('tools_equipment', 'purchase_price',      'Purchase Price',      'سعر الشراء',          'number', false, false, false, NULL, false, 'Equipment', 36, NULL),
  ('tools_equipment', 'supplier',            'Supplier',            'المورد',              'text',   false, false, false, NULL, false, 'Equipment', 37, NULL),
  ('tools_equipment', 'location',            'Location / Store',    'الموقع / المخزن',     'text',   false, false, false, NULL, false, 'Custody', 85, NULL),
  ('tools_equipment', 'warranty_expiry',     'Warranty Expiry',     'انتهاء الضمان',       'date',   false, false, false, NULL, false, 'Calibration and inspection', 125, NULL),
  ('tools_equipment', 'certificate_file',    'Certificate File',    'ملف الشهادة',         'file',   false, false, false, NULL, false, 'Calibration and inspection', 135, NULL),
  ('tools_equipment', 'maintenance_history', 'Maintenance History', 'سجل الصيانة',         'text',   false, false, false, NULL, false, 'Calibration and inspection', 137, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

SELECT tpl_sync_all();
