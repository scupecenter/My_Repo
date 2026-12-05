-- Car dispatcher and financial advances P1 fields (records review 2026-12-05, docs/plans/2026-12-05-car-advances-p1-fields.md).
-- Additive data seeds; no table, no contract path. Mirror: apps/api/prisma/migrations/4145_car_advances_p1_fields/migration.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('car_dispatcher', 'driver_licence_no',     'Driver Licence No.',     'رقم رخصة القيادة',    'text',   false, false, false, NULL, false, 'Vehicle', 62,  NULL),
  ('car_dispatcher', 'driver_licence_expiry', 'Driver Licence Expiry',  'انتهاء رخصة القيادة', 'date',   false, false, false, NULL, false, 'Vehicle', 64,  NULL),
  ('car_dispatcher', 'seats',                 'Seats / Capacity',       'المقاعد / السعة',     'number', false, false, false, NULL, false, 'Vehicle', 112, NULL),
  ('car_dispatcher', 'booking_approver',      'Booking Approved By',    'معتمد الحجز',         'user',   false, false, false, NULL, false, 'Booking', 262, NULL),
  ('car_dispatcher', 'odometer_start',        'Odometer Start (km)',    'عداد الانطلاق (كم)',  'number', false, false, false, NULL, false, 'Booking', 285, NULL),
  ('car_dispatcher', 'odometer_end',          'Odometer End (km)',      'عداد العودة (كم)',    'number', false, false, false, NULL, false, 'Booking', 286, NULL),
  ('car_dispatcher', 'fuel_liters',           'Fuel (liters)',          'الوقود (لتر)',        'number', false, false, false, NULL, false, 'Booking', 287, NULL),
  ('car_dispatcher', 'trip_cost',             'Trip Cost (LYD)',        'كلفة الرحلة (د.ل)',   'number', false, false, false, NULL, false, 'Booking', 288, NULL),
  ('car_dispatcher', 'cancellation_reason',   'Cancellation Reason',    'سبب الإلغاء',         'text',   false, false, false, NULL, false, 'Booking', 292, NULL),
  ('car_dispatcher', 'cancellation_date',     'Cancellation Date',      'تاريخ الإلغاء',       'date',   false, true,  false, NULL, false, 'Booking', 294, NULL),
  ('financial_advances', 'budget_ref',        'Budget / BOQ Ref',       'مرجع الميزانية / المقايسة', 'text', false, false, false, NULL, false, 'Advance', 76, NULL),
  ('financial_advances', 'approver',          'Approved By',            'المعتمد',             'user',   false, false, false, NULL, false, 'Advance', 72, NULL),
  ('financial_advances', 'approval_date',     'Approval Date',          'تاريخ الاعتماد',      'date',   false, true,  false, NULL, false, 'Advance', 74, NULL),
  ('financial_advances', 'settlement_date',   'Settlement Date',        'تاريخ التسوية',       'date',   false, true,  false, NULL, false, 'Advance', 182, NULL),
  ('financial_advances', 'write_off',         'Written Off',            'شُطب',                'yes_no', false, false, false, NULL, false, 'Advance', 184, NULL),
  ('financial_advances', 'receipt_verified',  'Receipt Verified',       'إيصال متحقق منه',     'yes_no', false, false, false, NULL, false, 'Expense', 250, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

SELECT tpl_sync_all();
