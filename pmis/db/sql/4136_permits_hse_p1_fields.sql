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

-- =====================================================================================================================
-- EHS / Permit to Work completion (ISDP-06): the missing named Permit to Work, PPE and person certificates.
-- permits_hse (wide, merged) and its toolbox_talk check already exist and are NOT rebuilt; hazards/controls,
-- crew and executor, start/suspend/extend/close guards with requester/approver/executor separation complete
-- the cycle in the same migration. This adds only what was
-- missing: register permit_to_work (hazardous work: tower climb, electrical, work at height, lifting, confined
-- space, hot work, excavation), register ehs_certificates (person/team certificates with expiry) and register
-- ppe_issues (PPE issued to a person, inspection due). Toolbox stays the EHSCheck field plus topic/date/presenter/
-- attendees on the permit itself. Settings: the lists below (Settings > Dropdown lists) and the ehs.ptw setting.
-- Separation: the approver may not be the requester or the creator (setting require_separation, on by default).
-- Guards run in the database on submit and on approval; notices go through the central reg_notify. No new table:
-- the register framework tables keep their RLS and grants; new functions are SECURITY DEFINER, closed to PUBLIC.
-- =====================================================================================================================

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('PTWWorkType',    'Permit to work type',   'نوع تصريح العمل',   false, 'pending', true,  'The hazardous work a Permit to Work covers: tower climb, electrical and the like.'),
  ('PTWHazardLevel', 'Hazard level',          'مستوى الخطورة',     false, 'pending', false, 'How hazardous the permitted work is.'),
  ('PTWStatus',      'Permit to work status', 'حالة تصريح العمل',  false, 'pending', false, 'Where a Permit to Work stands, from requested to closed.'),
  ('CertificateType','Certificate type',      'نوع الشهادة',       false, 'pending', true,  'The safety certificate a person or team holds.'),
  ('PPEType',        'PPE type',              'نوع مهمات الوقاية', false, 'pending', true,  'The personal protective equipment issued to a person.'),
  ('PPECondition',   'PPE condition',         'حالة مهمات الوقاية',false, 'pending', false, 'The condition of issued PPE.')
ON CONFLICT (code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('PTWWorkType', 'TowerClimb',    'Tower climb',     'صعود برج',        10),
  ('PTWWorkType', 'Electrical',    'Electrical work', 'أعمال كهرباء',    20),
  ('PTWWorkType', 'WorkAtHeight',  'Work at height',  'عمل على ارتفاع',  30),
  ('PTWWorkType', 'Lifting',       'Lifting',         'رفع أحمال',       40),
  ('PTWWorkType', 'ConfinedSpace', 'Confined space',  'أماكن محصورة',    50),
  ('PTWWorkType', 'HotWork',       'Hot work',        'أعمال ساخنة',     60),
  ('PTWWorkType', 'Excavation',    'Excavation',      'حفر',             70),
  ('PTWWorkType', 'RoofWork',      'Roof work',       'عمل على سطح',     80),
  ('PTWWorkType', 'Other',         'Other hazardous work', 'عمل خطر آخر', 90),
  ('PTWHazardLevel', 'Low',    'Low',    'منخفضة', 10),
  ('PTWHazardLevel', 'Medium', 'Medium', 'متوسطة', 20),
  ('PTWHazardLevel', 'High',   'High',   'عالية',  30),
  ('PTWStatus', 'Requested', 'Requested', 'مطلوب',   10),
  ('PTWStatus', 'Approved',  'Approved',  'معتمد',   20),
  ('PTWStatus', 'Active',    'Active',    'سارٍ',    30),
  ('PTWStatus', 'Suspended', 'Suspended', 'موقوف',   40),
  ('PTWStatus', 'Closed',    'Closed',    'مغلق',    50),
  ('PTWStatus', 'Rejected',  'Rejected',  'مرفوض',   60),
  ('PTWStatus', 'Expired',   'Expired',   'منتهٍ',   70),
  ('CertificateType', 'TowerClimb',    'Tower climb',        'صعود أبراج',      10),
  ('CertificateType', 'Electrical',    'Electrical safety',  'سلامة كهرباء',    20),
  ('CertificateType', 'WorkAtHeight',  'Work at height',     'عمل على ارتفاع',  30),
  ('CertificateType', 'FirstAid',      'First aid',          'إسعافات أولية',   40),
  ('CertificateType', 'FireFighting',  'Fire fighting',      'مكافحة حريق',     50),
  ('CertificateType', 'Rigging',       'Rigging and lifting','تجهيز ورفع',      60),
  ('CertificateType', 'HSEInduction',  'HSE induction',      'توجيه سلامة',     70),
  ('CertificateType', 'MedicalFitness','Medical fitness',    'لياقة طبية',      80),
  ('CertificateType', 'Other',         'Other certificate',  'شهادة أخرى',      90),
  ('PPEType', 'Helmet',          'Helmet',           'خوذة',            10),
  ('PPEType', 'Harness',         'Full body harness','حزام أمان كامل',  20),
  ('PPEType', 'Lanyard',         'Lanyard',          'حبل أمان',        30),
  ('PPEType', 'FallArrest',      'Fall arrest kit',  'عدة منع سقوط',    40),
  ('PPEType', 'ElectricalGloves','Electrical gloves','قفازات كهرباء',   50),
  ('PPEType', 'Gloves',          'Gloves',           'قفازات',          60),
  ('PPEType', 'SafetyShoes',     'Safety shoes',     'حذاء سلامة',      70),
  ('PPEType', 'EyeProtection',   'Eye protection',   'حماية عين',       80),
  ('PPEType', 'EarProtection',   'Ear protection',   'حماية أذن',       90),
  ('PPEType', 'Respirator',      'Respirator',       'كمامة تنفس',     100),
  ('PPEType', 'HiVisVest',       'Hi-vis vest',      'سترة عاكسة',     110),
  ('PPEType', 'Other',           'Other PPE',        'مهمات أخرى',     120),
  ('PPECondition', 'Good',    'Good',    'جيدة',   10),
  ('PPECondition', 'Worn',    'Worn',    'مستهلكة',20),
  ('PPECondition', 'Damaged', 'Damaged', 'تالفة',  30),
  ('PPECondition', 'Returned','Returned','مرجعة',  40),
  ('PPECondition', 'Lost',    'Lost',    'مفقودة', 50)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO register_definitions (register_key, name_en, name_ar, module_key, kind, site_scoped, multiple_per_site, record_types, approval_levels, rules, enabled, sort_order) VALUES
  ('permit_to_work',   'Permit to Work',    'تصريح العمل',        'permit_to_work',   'register', true, true, ARRAY[]::text[], 2, '{}'::jsonb, true, 230),
  ('ehs_certificates', 'EHS Certificates',  'شهادات السلامة',     'ehs_certificates', 'register', true, true, ARRAY[]::text[], 2, '{}'::jsonb, true, 231),
  ('ppe_issues',       'PPE Issues',        'تسليم مهمات الوقاية','ppe_issues',       'register', true, true, ARRAY[]::text[], 2, '{}'::jsonb, true, 232)
ON CONFLICT (register_key) DO NOTHING;

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('permit_to_work', 'ptw_no',            'PTW No.',            'رقم التصريح',       'text',      true,  false, false, NULL, true,  'Permit',   10, NULL),
  ('permit_to_work', 'work_type',         'Work Type',          'نوع العمل',         'list_code', true,  false, false, NULL, true,  'Permit',   20, 'PTWWorkType'),
  ('permit_to_work', 'hazard_level',      'Hazard Level',       'مستوى الخطورة',     'list_code', true,  false, false, NULL, true,  'Permit',   30, 'PTWHazardLevel'),
  ('permit_to_work', 'status',            'Status',             'الحالة',            'list_code', true,  false, false, NULL, true,  'Permit',   40, 'PTWStatus'),
  ('permit_to_work', 'work_description',  'Work Description',   'وصف العمل',         'text',      true,  false, false, NULL, false, 'Permit',   50, NULL),
  ('permit_to_work', 'permit_ref',        'Site Permit (Permits & HSE)', 'تصريح الموقع', 'text', false, false, false, NULL, false, 'Relations', 60, NULL),
  ('permit_to_work', 'task_ref',          'Task',               'المهمة',            'text',      false, false, false, NULL, false, 'Relations', 70, NULL),
  ('permit_to_work', 'work_order_ref',    'Work Order',         'أمر العمل',         'text',      false, false, false, NULL, false, 'Relations', 80, NULL),
  ('permit_to_work', 'team_ref',          'Team',               'الفريق',            'text',      false, false, false, NULL, true,  'Relations', 90, NULL),
  ('permit_to_work', 'certificate_ref',   'Certificate',        'الشهادة',           'text',      false, false, false, NULL, false, 'Relations',100, NULL),
  ('permit_to_work', 'ppe_ref',           'PPE Issue',          'تسليم الوقاية',     'text',      false, false, false, NULL, false, 'Relations',110, NULL),
  ('permit_to_work', 'requested_by',      'Requested By',       'طالب التصريح',      'user',      true,  false, false, NULL, true,  'People',   120, NULL),
  ('permit_to_work', 'approver',          'Approver',           'المعتمد',           'user',      true,  false, false, NULL, true,  'People',   130, NULL),
  ('permit_to_work', 'supervisor',        'Work Supervisor',    'مشرف العمل',        'user',      false, false, false, NULL, false, 'People',   140, NULL),
  ('permit_to_work', 'crew_size',         'Crew Size',          'عدد الفريق',        'number',    false, false, false, NULL, false, 'People',   150, NULL),
  ('permit_to_work', 'valid_from',        'Valid From',         'ساري من',           'date',      true,  false, false, NULL, true,  'Validity', 160, NULL),
  ('permit_to_work', 'valid_to',          'Valid To',           'ساري حتى',          'date',      true,  false, false, NULL, true,  'Validity', 170, NULL),
  ('permit_to_work', 'jsa_tra',           'JSA / TRA',          'JSA / TRA',         'list',      false, false, false, NULL, false, 'Checks',   180, 'EHSCheck'),
  ('permit_to_work', 'toolbox_talk',      'Toolbox Talk',       'Toolbox Talk',      'list',      false, false, false, NULL, false, 'Checks',   190, 'EHSCheck'),
  ('permit_to_work', 'toolbox_topic',     'Toolbox Topic',      'موضوع التوجيه',     'text',      false, false, false, NULL, false, 'Checks',   200, NULL),
  ('permit_to_work', 'toolbox_date',      'Toolbox Date',       'تاريخ التوجيه',     'date',      false, true,  false, NULL, false, 'Checks',   210, NULL),
  ('permit_to_work', 'toolbox_presenter', 'Toolbox Presenter',  'مقدم التوجيه',      'user',      false, false, false, NULL, false, 'Checks',   220, NULL),
  ('permit_to_work', 'toolbox_attendees', 'Toolbox Attendees',  'عدد الحضور',        'number',    false, false, false, NULL, false, 'Checks',   230, NULL),
  ('permit_to_work', 'ppe_verified',      'PPE Verified',       'فحص مهمات الوقاية', 'list',      false, false, false, NULL, false, 'Checks',   240, 'EHSCheck'),
  ('permit_to_work', 'certificates_verified', 'Certificates Verified', 'فحص الشهادات', 'list',   false, false, false, NULL, false, 'Checks',   250, 'EHSCheck'),
  ('permit_to_work', 'rescue_plan',       'Rescue Plan',        'خطة الإنقاذ',       'list',      false, false, false, NULL, false, 'Checks',   260, 'EHSCheck'),
  ('permit_to_work', 'loto',              'LOTO / Isolation',   'عزل الطاقة LOTO',   'list',      false, false, false, NULL, false, 'Checks',   270, 'EHSCheck'),
  ('permit_to_work', 'weather_check',     'Weather Check',      'فحص الطقس',         'list',      false, false, false, NULL, false, 'Checks',   280, 'EHSCheck'),
  ('permit_to_work', 'stop_work',         'Stop Work',          'إيقاف العمل',       'yes_no',    false, false, false, NULL, true,  'Close-out',290, NULL),
  ('permit_to_work', 'work_completed',    'Work Completed',     'اكتمل العمل',       'yes_no',    false, false, false, NULL, false, 'Close-out',300, NULL),
  ('permit_to_work', 'area_restored',     'Area Restored',      'أعيد الموقع كما كان','yes_no',   false, false, false, NULL, false, 'Close-out',310, NULL),
  ('permit_to_work', 'incident_during_work', 'Incident During Work', 'حادث أثناء العمل', 'yes_no', false, false, false, NULL, false, 'Close-out',320, NULL),
  ('permit_to_work', 'closed_by',         'Closed By',          'أغلقه',             'user',      false, false, false, NULL, false, 'Close-out',330, NULL),
  ('permit_to_work', 'closed_date',       'Closed Date',        'تاريخ الإغلاق',     'date',      false, true,  false, NULL, false, 'Close-out',340, NULL),
  ('permit_to_work', 'remark',            'Remark',             'ملاحظات',           'text',      false, false, false, NULL, false, 'Remark',   350, NULL),
  ('permit_to_work', 'hazards',           'Hazards',            'المخاطر',            'text',      false, false, false, NULL, false, 'Checks',   285, NULL),
  ('permit_to_work', 'controls',          'Controls',           'الضوابط',            'text',      false, false, false, NULL, false, 'Checks',   286, NULL),
  ('permit_to_work', 'crew_members',      'Crew Members',       'أعضاء الفريق',       'text',      false, false, false, NULL, false, 'People',   155, NULL),
  ('permit_to_work', 'executor',          'Executor',           'المنفذ',             'user',      false, false, false, NULL, true,  'People',   145, NULL),
  ('permit_to_work', 'started_date',      'Started Date',       'تاريخ البدء',        'date',      false, true,  false, NULL, false, 'Validity', 175, NULL),
  ('permit_to_work', 'suspend_reason',    'Suspend Reason',     'سبب الإيقاف',        'text',      false, false, false, NULL, false, 'Close-out',335, NULL),
  ('permit_to_work', 'extension_reason',  'Extension Reason',   'سبب التمديد',        'text',      false, false, false, NULL, false, 'Validity', 176, NULL),
  ('permit_to_work', 'extension_approved_by','Extension Approved By','معتمد التمديد', 'user',      false, false, false, NULL, false, 'Validity', 177, NULL),
  ('permit_to_work', 'extension_count',   'Extension Count',    'عدد مرات التمديد',   'number',    false, false, true,  NULL, true,  'Validity', 178, NULL),
  ('ehs_certificates', 'holder_name',     'Holder Name',        'اسم الحامل',        'text',      true,  false, false, NULL, true,  'Certificate', 10, NULL),
  ('ehs_certificates', 'holder_user',     'Holder (user)',      'الحامل',            'user',      false, false, false, NULL, false, 'Certificate', 20, NULL),
  ('ehs_certificates', 'certificate_type','Certificate Type',   'نوع الشهادة',       'list_code', true,  false, false, NULL, true,  'Certificate', 30, 'CertificateType'),
  ('ehs_certificates', 'certificate_no',  'Certificate No.',    'رقم الشهادة',       'text',      true,  false, false, NULL, true,  'Certificate', 40, NULL),
  ('ehs_certificates', 'issuer',          'Issuer',             'الجهة المصدرة',     'text',      false, false, false, NULL, false, 'Certificate', 50, NULL),
  ('ehs_certificates', 'issue_date',      'Issue Date',         'تاريخ الإصدار',     'date',      false, false, false, NULL, false, 'Validity',    60, NULL),
  ('ehs_certificates', 'expiry_date',     'Expiry Date',        'تاريخ الانتهاء',    'date',      true,  false, false, NULL, true,  'Validity',    70, NULL),
  ('ehs_certificates', 'certificate_file','Certificate Document','مستند الشهادة',    'file',      false, false, false, NULL, false, 'Certificate', 80, NULL),
  ('ehs_certificates', 'team_ref',        'Team',               'الفريق',            'text',      false, false, false, NULL, true,  'Relations',   90, NULL),
  ('ehs_certificates', 'remark',          'Remark',             'ملاحظات',           'text',      false, false, false, NULL, false, 'Remark',     100, NULL),
  ('ppe_issues', 'ppe_type',       'PPE Type',        'نوع المهمات',    'list_code', true,  false, false, NULL, true,  'PPE',       10, 'PPEType'),
  ('ppe_issues', 'serial_no',      'Serial No.',      'الرقم التسلسلي', 'text',      false, false, false, NULL, true,  'PPE',       20, NULL),
  ('ppe_issues', 'issued_to',      'Issued To',       'سلّمت إلى',      'user',      true,  false, false, NULL, true,  'Issue',     30, NULL),
  ('ppe_issues', 'issued_date',    'Issued Date',     'تاريخ التسليم',  'date',      true,  true,  false, NULL, true,  'Issue',     40, NULL),
  ('ppe_issues', 'inspection_due', 'Inspection Due',  'استحقاق الفحص',  'date',      false, false, false, NULL, true,  'Issue',     50, NULL),
  ('ppe_issues', 'condition',      'Condition',       'الحالة',         'list_code', false, false, false, NULL, true,  'Issue',     60, 'PPECondition'),
  ('ppe_issues', 'returned_date',  'Returned Date',   'تاريخ الإرجاع',  'date',      false, true,  false, NULL, false, 'Issue',     70, NULL),
  ('ppe_issues', 'team_ref',       'Team',            'الفريق',         'text',      false, false, false, NULL, true,  'Relations', 80, NULL),
  ('ppe_issues', 'remark',         'Remark',          'ملاحظات',        'text',      false, false, false, NULL, false, 'Remark',    90, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_sections (register_key, name_en, name_ar, sort_order)
SELECT v.register_key, v.name_en, v.name_ar, v.sort_order
  FROM (VALUES
    ('permit_to_work', 'Permit', 'التصريح', 10), ('permit_to_work', 'Relations', 'العلاقات', 20),
    ('permit_to_work', 'People', 'الأشخاص', 30), ('permit_to_work', 'Validity', 'الصلاحية', 40),
    ('permit_to_work', 'Checks', 'الفحوصات', 50), ('permit_to_work', 'Close-out', 'الإغلاق', 60),
    ('permit_to_work', 'Remark', 'ملاحظة', 70),
    ('ehs_certificates', 'Certificate', 'الشهادة', 10), ('ehs_certificates', 'Validity', 'الصلاحية', 20),
    ('ehs_certificates', 'Relations', 'العلاقات', 30), ('ehs_certificates', 'Remark', 'ملاحظة', 40),
    ('ppe_issues', 'PPE', 'المهمات', 10), ('ppe_issues', 'Issue', 'التسليم', 20),
    ('ppe_issues', 'Relations', 'العلاقات', 30), ('ppe_issues', 'Remark', 'ملاحظة', 40)
  ) AS v(register_key, name_en, name_ar, sort_order)
 WHERE NOT EXISTS (SELECT 1 FROM register_sections s WHERE s.register_key = v.register_key AND s.name_en = v.name_en);

INSERT INTO template_definitions (template_id, name, name_ar, target_entity, kind, register_key, module_key, custom_entity, match_keys, sort_order)
SELECT 'TPL-' || upper(replace(r.register_key, '_', '-')), r.name_en, r.name_ar, r.register_key, 'register', r.register_key, r.module_key, NULL,
       CASE r.register_key WHEN 'permit_to_work' THEN '[["site_code","ptw_no"]]'::jsonb
                           WHEN 'ehs_certificates' THEN '[["site_code","certificate_no"]]'::jsonb
                           ELSE '[["site_code","serial_no"]]'::jsonb END, r.sort_order
FROM register_definitions r WHERE r.register_key IN ('permit_to_work', 'ehs_certificates', 'ppe_issues')
ON CONFLICT (template_id) DO NOTHING;
SELECT tpl_sync_all();

INSERT INTO nav_item_catalogue (key, default_group, ord, added_in) VALUES
  ('permit_to_work', 'registers', 60, '4136'),
  ('ehs_certificates', 'registers', 61, '4136'),
  ('ppe_issues', 'registers', 62, '4136')
ON CONFLICT (key) DO NOTHING;

-- Declared relations: site is the record's own site; the rest are register links (enforce false, like the older
-- links; switch on in Settings > Register links after the orphan check).
INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT v.* FROM (VALUES
  ('permit_to_work', 'permit_ref',      'permits_hse',      NULL::text, true,  ARRAY['permit_type', 'status']::text[],        false, 1410),
  ('permit_to_work', 'work_order_ref',  'procurement',      NULL::text, true,  ARRAY['po_wo_no', 'pr_no']::text[],           false, 1420),
  ('permit_to_work', 'team_ref',        'contractors',      'team',     false, ARRAY['team_name', 'team_type']::text[],       false, 1430),
  ('permit_to_work', 'certificate_ref', 'ehs_certificates', NULL::text, true,  ARRAY['certificate_no', 'certificate_type']::text[], false, 1440),
  ('permit_to_work', 'ppe_ref',         'ppe_issues',       NULL::text, true,  ARRAY['ppe_type', 'serial_no']::text[],        false, 1450),
  ('ehs_certificates', 'team_ref',      'contractors',      'team',     false, ARRAY['team_name', 'team_type']::text[],       false, 1460),
  ('ppe_issues', 'team_ref',            'contractors',      'team',     false, ARRAY['team_name', 'team_type']::text[],       false, 1470)
) AS v(register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
 WHERE EXISTS (SELECT 1 FROM register_fields f WHERE f.register_key = v.register_key AND f.code = v.field_code)
   AND EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.target_register)
ON CONFLICT (register_key, field_code) DO NOTHING;

-- The PTW settings (one key; the admin edits the values, the guards read them on every write).
INSERT INTO settings (key, value, description, updated_at)
VALUES ('ehs.ptw', '{"require_separation": true, "require_executor_separation": true, "max_validity_days": 7, "require_toolbox": true, "require_certificates": true, "require_ppe": true, "allow_extension": true, "max_extensions": 2, "expiry_lead_days": [30, 14, 7]}'::jsonb,
        'Permit to Work (4136): requester/approver separation, longest validity in days, and which checks must be Done before approval.', now())
ON CONFLICT (key) DO NOTHING;

-- Expiry radar (0360): certificates, PPE inspection and the permit itself, 30/14/7 days ahead.
UPDATE settings
   SET value = jsonb_set(jsonb_set(jsonb_set(value,
       '{registers,ehs_certificates}', '{"field": "expiry_date", "lead_days": [30, 14, 7]}'::jsonb, true),
       '{registers,ppe_issues}', '{"field": "inspection_due", "lead_days": [30, 14, 7]}'::jsonb, true),
       '{registers,permit_to_work}', '{"field": "valid_to", "lead_days": [7, 3, 1]}'::jsonb, true)
 WHERE key = 'expiry.radar' AND jsonb_typeof(value -> 'registers') = 'object'
   AND NOT (value -> 'registers' ? 'permit_to_work');

-- The data reset parts, patched in place and idempotently (the 0184/4190 pattern).
DO $$
DECLARE def text;
  marker text := '    (''warranty_dlp'', ''registers'', ''project'', 303, ''Warranty / DLP Tracker'', ''متابعة الضمان وفترة العيوب'', ''{sites}''::text[]),';
  add text := E'\n    (''permit_to_work'', ''registers'', ''project'', 311, ''Permit to Work'', ''تصريح العمل'', ''{sites}''::text[]),'
           || E'\n    (''ehs_certificates'', ''registers'', ''project'', 312, ''EHS Certificates'', ''شهادات السلامة'', ''{sites}''::text[]),'
           || E'\n    (''ppe_issues'', ''registers'', ''project'', 313, ''PPE Issues'', ''تسليم مهمات الوقاية'', ''{sites}''::text[]),';
BEGIN
  def := pg_get_functiondef('public.data_reset_parts()'::regprocedure);
  IF position('''permit_to_work''' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'data_reset_parts() has no warranty_dlp row to patch'; END IF;
    EXECUTE replace(def, marker, marker || add);
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_register_part(text)'::regprocedure);
  IF position('''permit_to_work''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_register_part() has no tools_equipment key to patch'; END IF;
    EXECUTE regexp_replace(def, '''tools_equipment''', '''tools_equipment'', ''permit_to_work'', ''ehs_certificates'', ''ppe_issues''');
  END IF;
END $$;

-- Matrix cells: L1 entry (the requester side) and L2 approve (matrix level 3), seeded like 4190; the middle cell
-- stays empty and unused. Editable in the Matrix screen; nothing existing is overwritten.
DO $seed$
DECLARE r record; cid uuid; ids uuid[];
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('permit_to_work', 1, ARRAY['SITE_ENG_CW', 'SITE_ENG_TE']),
    ('permit_to_work', 2, ARRAY[]::text[]),
    ('permit_to_work', 3, ARRAY['CW_TL', 'TE_TL']),
    ('ehs_certificates', 1, ARRAY['SITE_ENG_CW', 'SITE_ENG_TE']),
    ('ehs_certificates', 2, ARRAY[]::text[]),
    ('ehs_certificates', 3, ARRAY['CW_TL', 'TE_TL']),
    ('ppe_issues', 1, ARRAY['SITE_ENG_CW', 'SITE_ENG_TE']),
    ('ppe_issues', 2, ARRAY[]::text[]),
    ('ppe_issues', 3, ARRAY['CW_TL', 'TE_TL'])
  ) AS v(code, lvl, role_codes) LOOP
    CONTINUE WHEN EXISTS (SELECT 1 FROM matrix_cells c WHERE c.register_key = r.code AND c.level = r.lvl AND c.region_id IS NULL);
    SELECT coalesce(array_agg(ro.id ORDER BY ro.code COLLATE "C"), ARRAY[]::uuid[]) INTO ids FROM roles ro WHERE ro.code = ANY (r.role_codes) AND ro.can_hold_matrix_levels;
    IF r.lvl <> 2 AND cardinality(ids) = 0 THEN CONTINUE; END IF;
    INSERT INTO matrix_cells (register_key, level, rule, region_id, is_global, updated_at) VALUES (r.code, r.lvl, 'any_one', NULL, true, now()) RETURNING id INTO cid;
    INSERT INTO matrix_cell_assignees (cell_id, kind, ref_id) SELECT cid, 'role', x FROM unnest(ids) AS x ON CONFLICT (cell_id, kind, ref_id) DO NOTHING;
  END LOOP;
END $seed$;

-- The PTW guard: separation of requester and approver, a sane validity window, the checks that must be Done
-- before approval (tower climb and electrical work always need certificates and rescue/LOTO as applicable), and a
-- linked certificate that still covers the whole validity window.
CREATE OR REPLACE FUNCTION ehs_ptw_settings() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce((SELECT value FROM public.settings WHERE key = 'ehs.ptw'), '{}'::jsonb)
$$;

CREATE OR REPLACE FUNCTION ehs_ptw_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cfg jsonb := public.ehs_ptw_settings(); d jsonb := NEW.data; errs jsonb := '[]'::jsonb;
  approving boolean := NEW.state IN ('in_review', 'in_approval', 'approved') OR coalesce(d ->> 'status', '') IN ('Approved', 'Active');
  old_status text := CASE WHEN TG_OP = 'UPDATE' THEN coalesce(OLD.data ->> 'status', 'Requested') END;
  new_status text := coalesce(d ->> 'status', 'Requested');
  cert_expiry date;
BEGIN
  IF public.app_is_seeding() OR public.app_actor() IS NULL THEN RETURN NEW; END IF;
  IF coalesce((cfg ->> 'require_separation')::boolean, true)
     AND nullif(d ->> 'approver', '') IS NOT NULL
     AND (d ->> 'approver' = nullif(d ->> 'requested_by', '') OR d ->> 'approver' = NEW.created_by::text) THEN
    errs := errs || public.reg_err_item('/data/approver', 'separation_of_duties', 'The approver may not be the requester or the person who created the permit.');
  END IF;
  IF coalesce((cfg ->> 'require_executor_separation')::boolean, true)
     AND nullif(d ->> 'approver', '') IS NOT NULL
     AND (d ->> 'approver' = nullif(d ->> 'executor', '') OR d ->> 'approver' = nullif(d ->> 'supervisor', '')) THEN
    errs := errs || public.reg_err_item('/data/approver', 'separation_of_duties', 'The approver may not be the executor or the work supervisor.');
  END IF;
  -- The cycle: requested -> approved/rejected -> active -> suspended/closed/
  -- expired, suspended -> active/closed. Terminal states never reopen.
  IF TG_OP = 'UPDATE' AND old_status IS DISTINCT FROM new_status AND NOT (
       (old_status = 'Requested' AND new_status IN ('Approved', 'Rejected', 'Closed'))
    OR (old_status = 'Approved' AND new_status IN ('Active', 'Suspended', 'Closed', 'Expired'))
    OR (old_status = 'Active' AND new_status IN ('Suspended', 'Closed', 'Expired'))
    OR (old_status = 'Suspended' AND new_status IN ('Active', 'Closed', 'Expired'))) THEN
    errs := errs || public.reg_err_item('/data/status', 'invalid_transition',
      'A Permit to Work moves Requested -> Approved -> Active -> Suspended/Closed/Expired; a terminal permit never reopens.');
  END IF;
  IF new_status = 'Active' THEN
    IF coalesce(d ->> 'stop_work', '') = 'true' THEN
      errs := errs || public.reg_err_item('/data/stop_work', 'stop_work', 'Stop work is on: the permit may not be Active.');
    END IF;
    IF nullif(d ->> 'valid_from', '') IS NOT NULL AND current_date < (d ->> 'valid_from')::date THEN
      errs := errs || public.reg_err_item('/data/valid_from', 'not_yet_valid', 'The permit is not valid yet.');
    END IF;
    IF nullif(d ->> 'valid_to', '') IS NOT NULL AND current_date > (d ->> 'valid_to')::date THEN
      errs := errs || public.reg_err_item('/data/valid_to', 'expired', 'The permit has expired; extend it with approval or close it.');
    END IF;
    IF nullif(d ->> 'started_date', '') IS NULL THEN
      NEW.data := jsonb_set(NEW.data, '{started_date}', to_jsonb(current_date::text), true);
      d := NEW.data;
    END IF;
  END IF;
  IF new_status = 'Suspended' AND coalesce(btrim(d ->> 'suspend_reason'), '') = ''
     AND coalesce(d ->> 'stop_work', '') <> 'true' THEN
    errs := errs || public.reg_err_item('/data/suspend_reason', 'required', 'Suspending a Permit to Work needs its reason (or stop work).');
  END IF;
  IF new_status = 'Closed' AND old_status IS DISTINCT FROM 'Closed' THEN
    IF nullif(d ->> 'closed_by', '') IS NULL THEN
      errs := errs || public.reg_err_item('/data/closed_by', 'required', 'Closing a Permit to Work names who closed it.');
    END IF;
    IF coalesce((cfg ->> 'require_executor_separation')::boolean, true)
       AND nullif(d ->> 'closed_by', '') IS NOT NULL AND d ->> 'closed_by' = nullif(d ->> 'approver', '') THEN
      errs := errs || public.reg_err_item('/data/closed_by', 'separation_of_duties', 'The approver does not close the permit; the executor or supervisor closes it.');
    END IF;
    IF coalesce(d ->> 'area_restored', '') <> 'true' AND coalesce(btrim(d ->> 'remark'), '') = '' THEN
      errs := errs || public.reg_err_item('/data/area_restored', 'required', 'Close-out confirms the area is restored, or explains it in the remark.');
    END IF;
    IF nullif(d ->> 'closed_date', '') IS NULL THEN
      NEW.data := jsonb_set(NEW.data, '{closed_date}', to_jsonb(current_date::text), true);
      d := NEW.data;
    END IF;
  END IF;
  -- Extension: moving Valid To later needs a reason and an approver who is
  -- neither requester nor executor, within the extension count setting.
  IF TG_OP = 'UPDATE' AND nullif(OLD.data ->> 'valid_to', '') IS NOT NULL
     AND nullif(d ->> 'valid_to', '') IS NOT NULL
     AND (d ->> 'valid_to')::date > (OLD.data ->> 'valid_to')::date THEN
    IF NOT coalesce((cfg ->> 'allow_extension')::boolean, true) THEN
      errs := errs || public.reg_err_item('/data/valid_to', 'extension_disabled', 'Extension is off in the ehs.ptw setting.');
    END IF;
    IF coalesce(btrim(d ->> 'extension_reason'), '') = '' THEN
      errs := errs || public.reg_err_item('/data/extension_reason', 'required', 'Extending a Permit to Work needs its reason.');
    END IF;
    IF nullif(d ->> 'extension_approved_by', '') IS NULL
       OR d ->> 'extension_approved_by' = nullif(d ->> 'requested_by', '')
       OR d ->> 'extension_approved_by' = nullif(d ->> 'executor', '') THEN
      errs := errs || public.reg_err_item('/data/extension_approved_by', 'separation_of_duties',
        'An extension is approved by somebody other than the requester and the executor.');
    END IF;
    IF coalesce((OLD.data ->> 'extension_count')::int, 0) >= coalesce((cfg ->> 'max_extensions')::int, 2) THEN
      errs := errs || public.reg_err_item('/data/valid_to', 'extension_limit', 'The permit reached the ehs.ptw max_extensions setting.');
    END IF;
    IF (d ->> 'valid_to')::date - (OLD.data ->> 'valid_to')::date > coalesce((cfg ->> 'max_validity_days')::int, 7) THEN
      errs := errs || public.reg_err_item('/data/valid_to', 'validity_too_long', 'One extension may not add more than the ehs.ptw max_validity_days setting.');
    END IF;
    NEW.data := jsonb_set(NEW.data, '{extension_count}',
      to_jsonb(coalesce((OLD.data ->> 'extension_count')::int, 0) + 1), true);
    d := NEW.data;
  END IF;
  IF nullif(d ->> 'valid_from', '') IS NOT NULL AND nullif(d ->> 'valid_to', '') IS NOT NULL THEN
    IF (d ->> 'valid_to')::date < (d ->> 'valid_from')::date THEN
      errs := errs || public.reg_err_item('/data/valid_to', 'invalid_window', 'Valid To is before Valid From.');
    ELSIF (d ->> 'valid_to')::date - (d ->> 'valid_from')::date + 1
          > coalesce((cfg ->> 'max_validity_days')::int, 7) * (1 + coalesce((d ->> 'extension_count')::int, 0)) THEN
      errs := errs || public.reg_err_item('/data/valid_to', 'validity_too_long', 'A Permit to Work may not run longer than the ehs.ptw max_validity_days setting.');
    END IF;
  END IF;
  IF approving THEN
    IF coalesce(d ->> 'jsa_tra', '') <> 'Done' THEN
      errs := errs || public.reg_err_item('/data/jsa_tra', 'check_required', 'JSA / TRA must be Done before a Permit to Work is approved.');
    END IF;
    IF coalesce((cfg ->> 'require_toolbox')::boolean, true) AND coalesce(d ->> 'toolbox_talk', '') <> 'Done' THEN
      errs := errs || public.reg_err_item('/data/toolbox_talk', 'check_required', 'The toolbox talk must be Done before a Permit to Work is approved.');
    END IF;
    IF coalesce((cfg ->> 'require_ppe')::boolean, true) AND coalesce(d ->> 'ppe_verified', '') <> 'Done' THEN
      errs := errs || public.reg_err_item('/data/ppe_verified', 'check_required', 'PPE must be verified before a Permit to Work is approved.');
    END IF;
    IF coalesce(d ->> 'work_type', '') IN ('TowerClimb', 'Electrical', 'WorkAtHeight') THEN
      IF coalesce((cfg ->> 'require_certificates')::boolean, true) AND coalesce(d ->> 'certificates_verified', '') <> 'Done' THEN
        errs := errs || public.reg_err_item('/data/certificates_verified', 'check_required', 'Certificates must be verified for tower climb, electrical and work-at-height permits.');
      END IF;
      IF coalesce(d ->> 'rescue_plan', '') <> 'Done' AND coalesce(d ->> 'work_type', '') <> 'Electrical' THEN
        errs := errs || public.reg_err_item('/data/rescue_plan', 'check_required', 'A rescue plan must be Done for tower climb and work-at-height permits.');
      END IF;
      IF coalesce(d ->> 'work_type', '') = 'Electrical' AND coalesce(d ->> 'loto', '') <> 'Done' THEN
        errs := errs || public.reg_err_item('/data/loto', 'check_required', 'LOTO / isolation must be Done for electrical permits.');
      END IF;
    END IF;
    IF nullif(d ->> 'certificate_ref', '') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      SELECT nullif(r.data ->> 'expiry_date', '')::date INTO cert_expiry
        FROM public.register_records r
       WHERE r.id = (d ->> 'certificate_ref')::uuid AND r.register_key = 'ehs_certificates';
      IF cert_expiry IS NOT NULL AND nullif(d ->> 'valid_to', '') IS NOT NULL AND cert_expiry < (d ->> 'valid_to')::date THEN
        errs := errs || public.reg_err_item('/data/certificate_ref', 'certificate_expired', 'The linked certificate expires before the permit ends.');
      END IF;
    END IF;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs));
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS b_ehs_ptw_guard ON register_records;
CREATE TRIGGER b_ehs_ptw_guard BEFORE INSERT OR UPDATE ON register_records
  FOR EACH ROW WHEN (NEW.register_key = 'permit_to_work') EXECUTE FUNCTION ehs_ptw_guard();

-- Central notices: the approver is told on submit; the requester and supervisor on approval, rejection, suspension
-- and stop-work. One engine (reg_notify), never a side channel.
CREATE OR REPLACE FUNCTION ehs_ptw_notify() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE label text := coalesce(nullif(NEW.data ->> 'ptw_no', ''), 'Permit to Work');
  requester uuid := nullif(NEW.data ->> 'requested_by', '')::uuid;
  approver uuid := nullif(NEW.data ->> 'approver', '')::uuid;
  supervisor uuid := nullif(NEW.data ->> 'supervisor', '')::uuid;
  actor uuid := public.app_actor();
BEGIN
  IF public.app_is_seeding() OR actor IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD.state = 'entry' AND NEW.state IN ('in_review', 'in_approval')
     AND approver IS NOT NULL AND approver <> actor THEN
    PERFORM public.reg_notify(approver, 'ptw_approval_requested', 'A Permit to Work waits for your approval',
      label || ' (' || coalesce(NEW.data ->> 'work_type', '') || ') was submitted for approval.', NEW.id);
  END IF;
  IF TG_OP = 'UPDATE' AND coalesce(OLD.data ->> 'status', '') IS DISTINCT FROM coalesce(NEW.data ->> 'status', '')
     AND coalesce(NEW.data ->> 'status', '') IN ('Approved', 'Rejected', 'Active', 'Suspended', 'Closed', 'Expired') THEN
    IF requester IS NOT NULL AND requester <> actor THEN
      PERFORM public.reg_notify(requester, 'ptw_status_changed', 'Your Permit to Work is ' || (NEW.data ->> 'status'),
        label || ' is now ' || (NEW.data ->> 'status') || '.', NEW.id);
    END IF;
    IF supervisor IS NOT NULL AND supervisor <> actor AND supervisor IS DISTINCT FROM requester THEN
      PERFORM public.reg_notify(supervisor, 'ptw_status_changed', 'A Permit to Work is ' || (NEW.data ->> 'status'),
        label || ' is now ' || (NEW.data ->> 'status') || '.', NEW.id);
    END IF;
  END IF;
  IF TG_OP = 'UPDATE' AND coalesce((NEW.data ->> 'extension_count')::int, 0)
       > coalesce((OLD.data ->> 'extension_count')::int, 0) THEN
    IF requester IS NOT NULL AND requester <> actor THEN
      PERFORM public.reg_notify(requester, 'ptw_extended', 'Your Permit to Work was extended',
        label || ' now runs to ' || coalesce(NEW.data ->> 'valid_to', '') || '.', NEW.id);
    END IF;
    IF supervisor IS NOT NULL AND supervisor <> actor AND supervisor IS DISTINCT FROM requester THEN
      PERFORM public.reg_notify(supervisor, 'ptw_extended', 'A Permit to Work was extended',
        label || ' now runs to ' || coalesce(NEW.data ->> 'valid_to', '') || '.', NEW.id);
    END IF;
  END IF;
  IF TG_OP = 'UPDATE' AND coalesce(OLD.data ->> 'stop_work', '') IS DISTINCT FROM 'true'
     AND coalesce(NEW.data ->> 'stop_work', '') = 'true' THEN
    IF requester IS NOT NULL AND requester <> actor THEN
      PERFORM public.reg_notify(requester, 'ptw_stop_work', 'Stop work on a Permit to Work', label || ' was stopped.', NEW.id);
    END IF;
    IF supervisor IS NOT NULL AND supervisor <> actor AND supervisor IS DISTINCT FROM requester THEN
      PERFORM public.reg_notify(supervisor, 'ptw_stop_work', 'Stop work on a Permit to Work', label || ' was stopped.', NEW.id);
    END IF;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS z_ehs_ptw_notify ON register_records;
CREATE TRIGGER z_ehs_ptw_notify AFTER UPDATE ON register_records
  FOR EACH ROW WHEN (NEW.register_key = 'permit_to_work') EXECUTE FUNCTION ehs_ptw_notify();

-- Live dashboard/report readings (no hand-written numbers) and the AI/Ask draft source. The API passes the caller's
-- regions per register (dashboard.view intersected with each register's view regions; NULL = every region, an empty
-- array = none), so a count never leaves the caller's scope. Only the latest version of each record counts, and a
-- voided latest version counts for nothing. The AI/Ask draft is read-only: nothing is written and no approval is
-- ever drafted as done; a record outside the caller's permit_to_work regions answers NULL (the API says 404).
DROP FUNCTION IF EXISTS ehs_ptw_dashboard();
DROP FUNCTION IF EXISTS ehs_ptw_ai_draft(uuid);
CREATE OR REPLACE FUNCTION ehs_ptw_dashboard(p_ptw_regions integer[] DEFAULT NULL,
                                             p_certificate_regions integer[] DEFAULT NULL,
                                             p_ppe_regions integer[] DEFAULT NULL) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  WITH latest AS (
    SELECT DISTINCT ON (r.entity_id) r.register_key, r.region_id, r.state, r.data
      FROM public.register_records r
     WHERE r.register_key IN ('permit_to_work', 'ehs_certificates', 'ppe_issues')
     ORDER BY r.entity_id, r.version_no DESC, r.created_at DESC, r.id DESC
  ), scoped AS (
    SELECT * FROM latest
     WHERE state <> 'voided'
       AND ((register_key = 'permit_to_work'   AND (p_ptw_regions IS NULL OR region_id = ANY (p_ptw_regions)))
         OR (register_key = 'ehs_certificates' AND (p_certificate_regions IS NULL OR region_id = ANY (p_certificate_regions)))
         OR (register_key = 'ppe_issues'       AND (p_ppe_regions IS NULL OR region_id = ANY (p_ppe_regions))))
  )
  SELECT jsonb_build_object(
    'ptw_by_status', coalesce((SELECT jsonb_agg(jsonb_build_object('status', s, 'count', n) ORDER BY s)
      FROM (SELECT coalesce(nullif(data ->> 'status', ''), 'Requested') AS s, count(*)::int AS n
              FROM scoped WHERE register_key = 'permit_to_work' GROUP BY 1) x), '[]'::jsonb),
    'ptw_active', (SELECT count(*)::int FROM scoped
                    WHERE register_key = 'permit_to_work' AND data ->> 'status' = 'Active'),
    'ptw_stop_work', (SELECT count(*)::int FROM scoped
                       WHERE register_key = 'permit_to_work' AND data ->> 'stop_work' = 'true'
                         AND coalesce(data ->> 'status', '') <> 'Closed'),
    'ptw_expired_open', (SELECT count(*)::int FROM scoped
                           WHERE register_key = 'permit_to_work' AND coalesce(data ->> 'status', '') IN ('Approved', 'Active', 'Suspended')
                             AND (data ->> 'valid_to') ~ '^\d{4}-\d{2}-\d{2}$'
                             AND (data ->> 'valid_to')::date < current_date),
    'ptw_extensions', (SELECT coalesce(sum(CASE WHEN (data ->> 'extension_count') ~ '^\d+$'
                                                THEN (data ->> 'extension_count')::int ELSE 0 END), 0)::int
                         FROM scoped WHERE register_key = 'permit_to_work'),
    'ptw_expiring_7d', (SELECT count(*)::int FROM scoped
                         WHERE register_key = 'permit_to_work' AND coalesce(data ->> 'status', '') IN ('Approved', 'Active')
                           AND (data ->> 'valid_to') ~ '^\d{4}-\d{2}-\d{2}$'
                           AND (data ->> 'valid_to')::date BETWEEN current_date AND current_date + 7),
    'certificates_expiring_30d', (SELECT count(*)::int FROM scoped
                                   WHERE register_key = 'ehs_certificates'
                                     AND (data ->> 'expiry_date') ~ '^\d{4}-\d{2}-\d{2}$'
                                     AND (data ->> 'expiry_date')::date BETWEEN current_date AND current_date + 30),
    'certificates_expired', (SELECT count(*)::int FROM scoped
                              WHERE register_key = 'ehs_certificates'
                                AND (data ->> 'expiry_date') ~ '^\d{4}-\d{2}-\d{2}$'
                                AND (data ->> 'expiry_date')::date < current_date),
    'ppe_inspection_due_30d', (SELECT count(*)::int FROM scoped
                                WHERE register_key = 'ppe_issues' AND coalesce(data ->> 'condition', '') <> 'Returned'
                                  AND (data ->> 'inspection_due') ~ '^\d{4}-\d{2}-\d{2}$'
                                  AND (data ->> 'inspection_due')::date BETWEEN current_date AND current_date + 30))
$$;

CREATE OR REPLACE FUNCTION ehs_ptw_ai_draft(p_record uuid, p_regions integer[] DEFAULT NULL) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('draft', true, 'register_key', r.register_key, 'record_id', r.id,
           'ptw_no', r.data ->> 'ptw_no', 'work_type', r.data ->> 'work_type',
           'hazard_level', r.data ->> 'hazard_level', 'status', r.data ->> 'status',
           'valid_from', r.data ->> 'valid_from', 'valid_to', r.data ->> 'valid_to',
           'hazards', r.data ->> 'hazards', 'controls', r.data ->> 'controls',
           'executor', r.data ->> 'executor', 'extension_count', r.data ->> 'extension_count',
           'checks', jsonb_build_object('jsa_tra', r.data ->> 'jsa_tra', 'toolbox_talk', r.data ->> 'toolbox_talk',
                     'ppe_verified', r.data ->> 'ppe_verified', 'certificates_verified', r.data ->> 'certificates_verified',
                     'rescue_plan', r.data ->> 'rescue_plan', 'loto', r.data ->> 'loto'),
           'note', 'Draft summary for AI/Ask; a person reviews and approves, the draft never approves.')
    FROM public.register_records r
   WHERE r.id = p_record AND r.register_key = 'permit_to_work' AND r.state <> 'voided'
     AND (p_regions IS NULL OR r.region_id = ANY (p_regions))
$$;

REVOKE ALL ON FUNCTION ehs_ptw_settings(), ehs_ptw_guard(), ehs_ptw_notify(),
  ehs_ptw_dashboard(integer[], integer[], integer[]), ehs_ptw_ai_draft(uuid, integer[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ehs_ptw_dashboard(integer[], integer[], integer[]), ehs_ptw_ai_draft(uuid, integer[]) TO pmis_app;

-- The live EHS / Permit to Work card joins the dashboard settings catalogue (idempotent; the stored function text is
-- patched, never replaced, so every other card stays). A card no saved list names is shown at the end by default.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.dashboard_settings_catalogue()'::regprocedure);
  IF position('"code":"ehs_ptw"' IN def) = 0 THEN
    IF position('{"code":"regions"' IN def) = 0 THEN RAISE EXCEPTION 'dashboard_settings_catalogue: the regions card was not found'; END IF;
    def := replace(def, '{"code":"regions"',
      '{"code":"ehs_ptw","label_en":"EHS / Permit to Work: active permits, stop-work, expiring certificates and PPE inspection due","label_ar":"السلامة وتصاريح العمل: التصاريح السارية وإيقاف العمل والشهادات المنتهية وفحص مهمات الوقاية"},' || chr(10) || '      {"code":"regions"');
    EXECUTE def;
  END IF;
END $$;
