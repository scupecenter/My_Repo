-- Permits & HSE P1 fields (records review 2026-12-05, docs/plans/2026-12-05-permits-hse-p1-fields.md). Additive data seeds; no table, no contract path.
-- Mirror: apps/api/prisma/migrations/4136_permits_hse_p1_fields/migration.sql (byte-identical).
-- The issued permit document, issuing authority and fee, renewal link and reminder, and the N/A approver as a user.
-- The PTW checks are already the Settings list EHSCheck (056) - nothing to convert.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('permits_hse', 'issuing_authority',     'Issuing Authority',     'الجهة المصدرة',        'text',   false, false, false, NULL, false, 'Permit',   32, NULL),
  ('permits_hse', 'permit_fee',            'Permit Fee (LYD)',      'رسوم التصريح (د.ل)',   'number', false, false, false, NULL, false, 'Permit',   34, NULL),
  ('permits_hse', 'fee_receipt_ref',       'Fee Receipt Ref',       'مرجع إيصال الرسوم',    'text',   false, false, false, NULL, false, 'Permit',   36, NULL),
  ('permits_hse', 'permit_file',           'Permit Document',       'مستند التصريح',        'file',   false, false, false, NULL, false, 'Permit',   38, NULL),
  ('permits_hse', 'renewal_of',            'Renewal Of',            'تجديد لتصريح',         'text',   false, false, false, NULL, false, 'Validity', 62, NULL),
  ('permits_hse', 'renewal_reminder_date', 'Renewal Reminder Date', 'تاريخ تذكير التجديد',  'date',   false, false, false, NULL, false, 'Validity', 64, NULL),
  ('permits_hse', 'na_approved_by_user',   'N/A Approved By',       'اعتماد عدم الانطباق',  'user',   false, false, false, NULL, false, 'N/A',      85, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

-- A renewal points at the permit it renews (same register, same site); a hint, not enforced.
INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT 'permits_hse', 'renewal_of', 'permits_hse', NULL, true, ARRAY['permit_type', 'status'], false, 1380
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = 'permits_hse')
ON CONFLICT (register_key, field_code) DO NOTHING;

SELECT tpl_sync_all();
