-- 9928_construction_registers: delay recovery, construction claims, EOT, HSE actions, final account and
-- handover registers, as-built verification fields, construction settings and starter templates.
-- Mirror: db/sql/9928_construction_registers.sql (byte-identical). Additive only, stacked on 8074.
-- The registers ride the generic framework (forms, approval, templates, links); no grant is seeded, so they
-- are off until an admin grants the modules. Permits/HSE, incidents, as-built and meetings already exist and
-- are linked, not rebuilt. Settings group construction carries the notice periods the rules enforce.
SELECT set_config('app.region_ids', '*', true);


INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES ('DelayCause', 'Delay cause', 'سبب التأخير', false, 'pending', false, 'Construction registers (9928).') ON CONFLICT (code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('DelayCause', 'Employer', 'Employer', 'جهة العمل', 10),
  ('DelayCause', 'Contractor', 'Contractor', 'المقاول', 20),
  ('DelayCause', 'ForceMajeure', 'Force majeure', 'قوة قاهرة', 30),
  ('DelayCause', 'Weather', 'Weather', 'الطقس', 40),
  ('DelayCause', 'Materials', 'Materials', 'المواد', 50),
  ('DelayCause', 'Design', 'Design', 'التصميم', 60),
  ('DelayCause', 'Access', 'Access', 'الوصول إلى الموقع', 70),
  ('DelayCause', 'Other', 'Other', 'أخرى', 80)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES ('ClaimType', 'Claim type', 'نوع المطالبة', false, 'pending', false, 'Construction registers (9928).') ON CONFLICT (code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('ClaimType', 'ExtensionOfTime', 'Extension of time', 'تمديد مدة', 10),
  ('ClaimType', 'Prolongation', 'Prolongation cost', 'تكلفة إطالة', 20),
  ('ClaimType', 'Disruption', 'Disruption', 'تعطيل', 30),
  ('ClaimType', 'Variation', 'Variation', 'تغيير', 40),
  ('ClaimType', 'Acceleration', 'Acceleration', 'تسريع', 50),
  ('ClaimType', 'Other', 'Other', 'أخرى', 60)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES ('DelayAnalysisMethod', 'Delay analysis method', 'طريقة تحليل التأخير', false, 'pending', false, 'Construction registers (9928).') ON CONFLICT (code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('DelayAnalysisMethod', 'AsPlannedVsAsBuilt', 'As-planned vs as-built', 'المخطط مقابل المنفذ', 10),
  ('DelayAnalysisMethod', 'ImpactedAsPlanned', 'Impacted as-planned', 'المخطط المتأثر', 20),
  ('DelayAnalysisMethod', 'CollapsedAsBuilt', 'Collapsed as-built', 'المنفذ المنهار', 30),
  ('DelayAnalysisMethod', 'TimeImpact', 'Time impact analysis', 'تحليل الأثر الزمني', 40),
  ('DelayAnalysisMethod', 'Windows', 'Windows analysis', 'تحليل النوافذ', 50)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES ('HseSource', 'HSE source', 'مصدر السلامة', false, 'pending', false, 'Construction registers (9928).') ON CONFLICT (code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('HseSource', 'Inspection', 'Inspection', 'تفتيش', 10),
  ('HseSource', 'Incident', 'Incident', 'حادث', 20),
  ('HseSource', 'NearMiss', 'Near miss', 'حادث وشيك', 30),
  ('HseSource', 'Audit', 'Audit', 'تدقيق', 40),
  ('HseSource', 'Permit', 'Permit to work', 'تصريح عمل', 50)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES ('HseSeverity', 'HSE severity', 'خطورة السلامة', false, 'pending', false, 'Construction registers (9928).') ON CONFLICT (code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('HseSeverity', 'Low', 'Low', 'منخفضة', 10),
  ('HseSeverity', 'Medium', 'Medium', 'متوسطة', 20),
  ('HseSeverity', 'High', 'High', 'عالية', 30),
  ('HseSeverity', 'Critical', 'Critical', 'حرجة', 40)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES ('ConstructionStatus', 'Construction status', 'حالة الإنشاءات', false, 'pending', false, 'Construction registers (9928).') ON CONFLICT (code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('ConstructionStatus', 'Draft', 'Draft', 'مسودة', 10),
  ('ConstructionStatus', 'Submitted', 'Submitted', 'مقدمة', 20),
  ('ConstructionStatus', 'UnderReview', 'Under review', 'قيد المراجعة', 30),
  ('ConstructionStatus', 'Approved', 'Approved', 'معتمدة', 40),
  ('ConstructionStatus', 'Rejected', 'Rejected', 'مرفوضة', 50),
  ('ConstructionStatus', 'Closed', 'Closed', 'مغلقة', 60)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO register_definitions (register_key, name_en, name_ar, module_key, kind, site_scoped, multiple_per_site, record_types, approval_levels, rules, enabled, sort_order) VALUES
  ('delay_recovery', 'Delay Recovery Plans', 'خطط استرداد التأخير', 'delay_recovery', 'register', true, true, ARRAY[]::text[], 2, '{}'::jsonb, true, 231),
  ('construction_claims', 'Construction Claims', 'مطالبات الإنشاءات', 'construction_claims', 'register', true, true, ARRAY[]::text[], 2, '{}'::jsonb, true, 232),
  ('eot_requests', 'Extension of Time (EOT)', 'تمديد مدة التنفيذ', 'eot_requests', 'register', true, true, ARRAY[]::text[], 2, '{}'::jsonb, true, 233),
  ('hse_actions', 'HSE Actions', 'إجراءات السلامة والصحة والبيئة', 'hse_actions', 'register', true, true, ARRAY[]::text[], 2, '{}'::jsonb, true, 234),
  ('final_account', 'Final Account and Handover', 'الحساب الختامي والتسليم', 'final_account', 'register', true, true, ARRAY[]::text[], 2, '{}'::jsonb, true, 235)
ON CONFLICT (register_key) DO NOTHING;

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('delay_recovery', 'plan_code', 'Plan Code', 'رمز الخطة', 'text', true, false, false, NULL, true, 'Plan', 10, NULL),
  ('delay_recovery', 'title', 'Title', 'العنوان', 'text', true, false, false, NULL, true, 'Plan', 20, NULL),
  ('delay_recovery', 'delay_cause', 'Delay Cause', 'سبب التأخير', 'list_code', true, false, false, NULL, true, 'Delay', 30, 'DelayCause'),
  ('delay_recovery', 'delay_days', 'Delay (Days)', 'التأخير (أيام)', 'number', true, false, false, NULL, true, 'Delay', 40, NULL),
  ('delay_recovery', 'baseline_finish', 'Baseline Finish', 'الإنهاء الأساسي', 'date', false, false, false, NULL, true, 'Delay', 50, NULL),
  ('delay_recovery', 'forecast_finish', 'Forecast Finish', 'الإنهاء المتوقع', 'date', false, false, false, NULL, true, 'Delay', 60, NULL),
  ('delay_recovery', 'recovery_actions', 'Recovery Actions', 'إجراءات الاسترداد', 'text', true, false, false, NULL, true, 'Recovery', 70, NULL),
  ('delay_recovery', 'recovery_days', 'Days Recovered', 'الأيام المستردة', 'number', false, false, false, NULL, true, 'Recovery', 80, NULL),
  ('delay_recovery', 'recovery_cost', 'Recovery Cost', 'تكلفة الاسترداد', 'number', false, false, false, NULL, true, 'Recovery', 90, NULL),
  ('delay_recovery', 'owner', 'Owner', 'المسؤول', 'user', false, false, false, NULL, true, 'Recovery', 100, NULL),
  ('delay_recovery', 'status', 'Status', 'الحالة', 'list_code', true, false, false, NULL, true, 'Recovery', 110, 'ConstructionStatus'),
  ('delay_recovery', 'remark', 'Remark', 'ملاحظات', 'text', false, false, false, NULL, true, 'Remark', 120, NULL),
  ('construction_claims', 'claim_code', 'Claim Code', 'رمز المطالبة', 'text', true, false, false, NULL, true, 'Claim', 10, NULL),
  ('construction_claims', 'title', 'Title', 'العنوان', 'text', true, false, false, NULL, true, 'Claim', 20, NULL),
  ('construction_claims', 'claim_type', 'Claim Type', 'نوع المطالبة', 'list_code', true, false, false, NULL, true, 'Claim', 30, 'ClaimType'),
  ('construction_claims', 'event_date', 'Event Date', 'تاريخ الحدث', 'date', true, false, false, NULL, true, 'Notice', 40, NULL),
  ('construction_claims', 'notice_date', 'Notice Date', 'تاريخ الإشعار', 'date', false, false, false, NULL, true, 'Notice', 50, NULL),
  ('construction_claims', 'notice_ref', 'Notice Reference', 'مرجع الإشعار', 'text', false, false, false, NULL, true, 'Notice', 60, NULL),
  ('construction_claims', 'claimed_amount', 'Claimed Amount', 'المبلغ المطالب به', 'number', false, false, false, NULL, true, 'Quantum', 70, NULL),
  ('construction_claims', 'claimed_days', 'Claimed Days', 'الأيام المطالب بها', 'number', false, false, false, NULL, true, 'Quantum', 80, NULL),
  ('construction_claims', 'assessed_amount', 'Assessed Amount', 'المبلغ المقيم', 'number', false, false, false, NULL, true, 'Quantum', 90, NULL),
  ('construction_claims', 'awarded_amount', 'Awarded Amount', 'المبلغ المحكوم به', 'number', false, false, false, NULL, true, 'Quantum', 100, NULL),
  ('construction_claims', 'contract_clause', 'Contract Clause', 'بند العقد', 'text', false, false, false, NULL, true, 'Claim', 110, NULL),
  ('construction_claims', 'status', 'Status', 'الحالة', 'list_code', true, false, false, NULL, true, 'Claim', 120, 'ConstructionStatus'),
  ('construction_claims', 'remark', 'Remark', 'ملاحظات', 'text', false, false, false, NULL, true, 'Remark', 130, NULL),
  ('eot_requests', 'eot_code', 'EOT Code', 'رمز التمديد', 'text', true, false, false, NULL, true, 'Request', 10, NULL),
  ('eot_requests', 'title', 'Title', 'العنوان', 'text', true, false, false, NULL, true, 'Request', 20, NULL),
  ('eot_requests', 'event_date', 'Event Date', 'تاريخ الحدث', 'date', true, false, false, NULL, true, 'Notice', 30, NULL),
  ('eot_requests', 'notice_date', 'Notice Date', 'تاريخ الإشعار', 'date', false, false, false, NULL, true, 'Notice', 40, NULL),
  ('eot_requests', 'particulars_date', 'Particulars Date', 'تاريخ التفاصيل', 'date', false, false, false, NULL, true, 'Notice', 50, NULL),
  ('eot_requests', 'requested_days', 'Requested Days', 'الأيام المطلوبة', 'number', true, false, false, NULL, true, 'Assessment', 60, NULL),
  ('eot_requests', 'granted_days', 'Granted Days', 'الأيام الممنوحة', 'number', false, false, false, NULL, true, 'Assessment', 70, NULL),
  ('eot_requests', 'original_completion', 'Original Completion', 'الإكمال الأصلي', 'date', false, false, false, NULL, true, 'Assessment', 80, NULL),
  ('eot_requests', 'revised_completion', 'Revised Completion', 'الإكمال المعدل', 'date', false, false, false, NULL, true, 'Assessment', 90, NULL),
  ('eot_requests', 'delay_analysis_method', 'Delay Analysis Method', 'طريقة تحليل التأخير', 'list_code', false, false, false, NULL, true, 'Assessment', 100, 'DelayAnalysisMethod'),
  ('eot_requests', 'status', 'Status', 'الحالة', 'list_code', true, false, false, NULL, true, 'Request', 110, 'ConstructionStatus'),
  ('eot_requests', 'remark', 'Remark', 'ملاحظات', 'text', false, false, false, NULL, true, 'Remark', 120, NULL),
  ('hse_actions', 'action_code', 'Action Code', 'رمز الإجراء', 'text', true, false, false, NULL, true, 'Action', 10, NULL),
  ('hse_actions', 'title', 'Title', 'العنوان', 'text', true, false, false, NULL, true, 'Action', 20, NULL),
  ('hse_actions', 'source', 'Source', 'المصدر', 'list_code', true, false, false, NULL, true, 'Action', 30, 'HseSource'),
  ('hse_actions', 'severity', 'Severity', 'الخطورة', 'list_code', true, false, false, NULL, true, 'Action', 40, 'HseSeverity'),
  ('hse_actions', 'observed_date', 'Observed Date', 'تاريخ الملاحظة', 'date', true, false, false, NULL, true, 'Action', 50, NULL),
  ('hse_actions', 'due_date', 'Due Date', 'تاريخ الاستحقاق', 'date', false, false, false, NULL, true, 'Action', 60, NULL),
  ('hse_actions', 'owner', 'Owner', 'المسؤول', 'user', false, false, false, NULL, true, 'Action', 70, NULL),
  ('hse_actions', 'corrective_action', 'Corrective Action', 'الإجراء التصحيحي', 'text', false, false, false, NULL, true, 'Closure', 80, NULL),
  ('hse_actions', 'closed_date', 'Closed Date', 'تاريخ الإغلاق', 'date', false, false, false, NULL, true, 'Closure', 90, NULL),
  ('hse_actions', 'status', 'Status', 'الحالة', 'list_code', true, false, false, NULL, true, 'Action', 100, 'ConstructionStatus'),
  ('hse_actions', 'remark', 'Remark', 'ملاحظات', 'text', false, false, false, NULL, true, 'Remark', 110, NULL),
  ('final_account', 'account_code', 'Account Code', 'رمز الحساب', 'text', true, false, false, NULL, true, 'Account', 10, NULL),
  ('final_account', 'title', 'Title', 'العنوان', 'text', true, false, false, NULL, true, 'Account', 20, NULL),
  ('final_account', 'contract_value', 'Contract Value', 'قيمة العقد', 'number', false, false, false, NULL, true, 'Account', 30, NULL),
  ('final_account', 'variations_value', 'Variations Value', 'قيمة التغييرات', 'number', false, false, false, NULL, true, 'Account', 40, NULL),
  ('final_account', 'claims_value', 'Claims Value', 'قيمة المطالبات', 'number', false, false, false, NULL, true, 'Account', 50, NULL),
  ('final_account', 'final_value', 'Final Value', 'القيمة النهائية', 'number', false, false, false, NULL, true, 'Account', 60, NULL),
  ('final_account', 'retention_released', 'Retention Released', 'المحتجَز المفرج عنه', 'number', false, false, false, NULL, true, 'Account', 70, NULL),
  ('final_account', 'handover_date', 'Handover Date', 'تاريخ التسليم', 'date', false, false, false, NULL, true, 'Handover', 80, NULL),
  ('final_account', 'handover_certificate_ref', 'Handover Certificate', 'شهادة التسليم', 'text', false, false, false, NULL, true, 'Handover', 90, NULL),
  ('final_account', 'as_built_ref', 'As-Built Reference', 'مرجع المخططات المنفذة', 'text', false, false, false, NULL, true, 'Handover', 100, NULL),
  ('final_account', 'om_manuals_ref', 'O&M Manuals Reference', 'مرجع أدلة التشغيل والصيانة', 'text', false, false, false, NULL, true, 'Handover', 110, NULL),
  ('final_account', 'dlp_end_date', 'Defects Liability End', 'نهاية فترة العيوب', 'date', false, false, false, NULL, true, 'Handover', 120, NULL),
  ('final_account', 'status', 'Status', 'الحالة', 'list_code', true, false, false, NULL, true, 'Account', 130, 'ConstructionStatus'),
  ('final_account', 'remark', 'Remark', 'ملاحظات', 'text', false, false, false, NULL, true, 'Remark', 140, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_sections (register_key, name_en, name_ar, sort_order)
SELECT v.register_key, v.name_en, v.name_ar, v.sort_order FROM (VALUES
  ('delay_recovery', 'Plan', 'Plan', 10),
  ('delay_recovery', 'Delay', 'Delay', 20),
  ('delay_recovery', 'Recovery', 'Recovery', 30),
  ('delay_recovery', 'Remark', 'Remark', 40),
  ('construction_claims', 'Claim', 'Claim', 10),
  ('construction_claims', 'Notice', 'Notice', 20),
  ('construction_claims', 'Quantum', 'Quantum', 30),
  ('construction_claims', 'Remark', 'Remark', 40),
  ('eot_requests', 'Request', 'Request', 10),
  ('eot_requests', 'Notice', 'Notice', 20),
  ('eot_requests', 'Assessment', 'Assessment', 30),
  ('eot_requests', 'Remark', 'Remark', 40),
  ('hse_actions', 'Action', 'Action', 10),
  ('hse_actions', 'Closure', 'Closure', 20),
  ('hse_actions', 'Remark', 'Remark', 30),
  ('final_account', 'Account', 'Account', 10),
  ('final_account', 'Handover', 'Handover', 20),
  ('final_account', 'Remark', 'Remark', 30)) AS v(register_key, name_en, name_ar, sort_order)
 WHERE NOT EXISTS (SELECT 1 FROM register_sections s WHERE s.register_key = v.register_key AND s.name_en = v.name_en);

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue)
SELECT 'as_built', v.code, v.label_en, v.label_ar, v.field_type, false, false, false, NULL, true, 'Verification', v.sort_order, NULL
  FROM (VALUES ('asbuilt_verification_status', 'Verification Status', 'حالة التحقق', 'text', 900),
               ('redline_ref', 'Redline Reference', 'مرجع التعديلات الحمراء', 'text', 910),
               ('survey_ref', 'Survey Reference', 'مرجع المسح', 'text', 920),
               ('handover_package_ref', 'Handover Package', 'حزمة التسليم', 'text', 930))
       AS v(code, label_en, label_ar, field_type, sort_order)
 WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = 'as_built')
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO nav_item_catalogue (key, default_group, ord, added_in) VALUES
       ('delay_recovery', 'registers', 50, '9928'),
       ('construction_claims', 'registers', 51, '9928'),
       ('eot_requests', 'registers', 52, '9928'),
       ('hse_actions', 'registers', 53, '9928'),
       ('final_account', 'registers', 54, '9928')
ON CONFLICT (key) DO NOTHING;

INSERT INTO template_definitions (template_id, name, name_ar, target_entity, kind, register_key, module_key, custom_entity, match_keys, sort_order)
SELECT 'TPL-DELAY-RECOVERY', r.name_en, r.name_ar, r.register_key, 'register', r.register_key, r.module_key, NULL, '[["site_code","plan_code"]]'::jsonb, r.sort_order
FROM register_definitions r WHERE r.register_key = 'delay_recovery'
ON CONFLICT (template_id) DO NOTHING;

INSERT INTO template_definitions (template_id, name, name_ar, target_entity, kind, register_key, module_key, custom_entity, match_keys, sort_order)
SELECT 'TPL-CONSTRUCTION-CLAIMS', r.name_en, r.name_ar, r.register_key, 'register', r.register_key, r.module_key, NULL, '[["site_code","claim_code"]]'::jsonb, r.sort_order
FROM register_definitions r WHERE r.register_key = 'construction_claims'
ON CONFLICT (template_id) DO NOTHING;

INSERT INTO template_definitions (template_id, name, name_ar, target_entity, kind, register_key, module_key, custom_entity, match_keys, sort_order)
SELECT 'TPL-EOT-REQUESTS', r.name_en, r.name_ar, r.register_key, 'register', r.register_key, r.module_key, NULL, '[["site_code","eot_code"]]'::jsonb, r.sort_order
FROM register_definitions r WHERE r.register_key = 'eot_requests'
ON CONFLICT (template_id) DO NOTHING;

INSERT INTO template_definitions (template_id, name, name_ar, target_entity, kind, register_key, module_key, custom_entity, match_keys, sort_order)
SELECT 'TPL-HSE-ACTIONS', r.name_en, r.name_ar, r.register_key, 'register', r.register_key, r.module_key, NULL, '[["site_code","action_code"]]'::jsonb, r.sort_order
FROM register_definitions r WHERE r.register_key = 'hse_actions'
ON CONFLICT (template_id) DO NOTHING;

INSERT INTO template_definitions (template_id, name, name_ar, target_entity, kind, register_key, module_key, custom_entity, match_keys, sort_order)
SELECT 'TPL-FINAL-ACCOUNT', r.name_en, r.name_ar, r.register_key, 'register', r.register_key, r.module_key, NULL, '[["site_code","account_code"]]'::jsonb, r.sort_order
FROM register_definitions r WHERE r.register_key = 'final_account'
ON CONFLICT (template_id) DO NOTHING;

SELECT tpl_sync_all();

-- Construction settings (notice periods and requirements), patched into the system-values catalogue once.
DO $$
DECLARE def text; add_rows text;
BEGIN
  def := pg_get_functiondef('public.system_values_catalogue()'::regprocedure);
  IF position('construction.eot_notice_days' IN def) > 0 THEN RETURN; END IF;
  add_rows := '
    {"group": "construction", "key": "construction.eot_notice_days", "kind": "int", "min": 1, "max": 365, "default": 28},
    {"group": "construction", "key": "construction.claim_notice_days", "kind": "int", "min": 1, "max": 365, "default": 28},
    {"group": "construction", "key": "construction.hse_action_due_days", "kind": "int", "min": 1, "max": 365, "default": 7},
    {"group": "construction", "key": "construction.final_account_required", "kind": "bool", "default": false}
  ]';
  IF def !~ '\}\s*\]''::jsonb' THEN RAISE EXCEPTION 'system_values_catalogue has an unexpected shape'; END IF;
  def := regexp_replace(def, '\}(\s*)\]''::jsonb', '},' || replace(add_rows, '\', '\\') || '''::jsonb');
  EXECUTE def;
END $$;

-- One rules trigger for the five registers: notice deadlines from the settings, date order, non-negative
-- amounts and days, and a closed HSE action carries its corrective action and closed date.
CREATE OR REPLACE FUNCTION public.construction_rules() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  d jsonb := NEW.data; errs jsonb := '[]'::jsonb;
  live boolean := NEW.state = 'entry' OR (TG_OP = 'UPDATE' AND OLD.state = 'entry' AND NEW.state <> 'voided');
  notice_days int; k text;
BEGIN
  IF NOT live THEN RETURN NEW; END IF;
  FOREACH k IN ARRAY ARRAY['delay_days','recovery_days','recovery_cost','claimed_amount','claimed_days',
                           'assessed_amount','awarded_amount','requested_days','granted_days',
                           'contract_value','variations_value','claims_value','final_value','retention_released'] LOOP
    IF coalesce(d ->> k, '') ~ '^-' THEN
      errs := errs || public.reg_err_item('/data/' || k, 'out_of_range', 'Amounts and days are never negative.');
    END IF;
  END LOOP;
  IF NEW.register_key IN ('construction_claims', 'eot_requests')
     AND coalesce(d ->> 'event_date', '') <> '' AND coalesce(d ->> 'notice_date', '') <> '' THEN
    IF d ->> 'notice_date' < d ->> 'event_date' THEN
      errs := errs || public.reg_err_item('/data/notice_date', 'date_error', 'The notice follows the event.');
    END IF;
    notice_days := coalesce((SELECT (x.value #>> '{}')::int FROM public.settings x
                              WHERE x.key = CASE WHEN NEW.register_key = 'eot_requests'
                                                 THEN 'construction.eot_notice_days'
                                                 ELSE 'construction.claim_notice_days' END
                                AND (x.value #>> '{}') ~ '^[0-9]{1,9}$'), 28);
    BEGIN
      IF (d ->> 'notice_date')::date > (d ->> 'event_date')::date + notice_days THEN
        errs := errs || public.reg_err_item('/data/notice_date', 'date_error',
          'The notice is later than the configured notice period; record the reason in the remark.');
      END IF;
    EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN NULL;
    END;
  END IF;
  IF NEW.register_key = 'hse_actions' AND coalesce(d ->> 'status', '') = 'Closed' THEN
    IF char_length(btrim(coalesce(d ->> 'corrective_action', ''))) = 0 THEN
      errs := errs || public.reg_err_item('/data/corrective_action', 'required', 'A closed HSE action carries its corrective action.');
    END IF;
    IF coalesce(d ->> 'closed_date', '') = '' THEN
      errs := errs || public.reg_err_item('/data/closed_date', 'required', 'A closed HSE action carries its closed date.');
    END IF;
  END IF;
  IF NEW.register_key = 'final_account' AND coalesce(d ->> 'status', '') = 'Closed'
     AND coalesce((SELECT x.value = 'true'::jsonb FROM public.settings x
                    WHERE x.key = 'construction.final_account_required'), false)
     AND (coalesce(d ->> 'final_value', '') = '' OR coalesce(d ->> 'handover_certificate_ref', '') = ''
          OR coalesce(d ->> 'as_built_ref', '') = '') THEN
    errs := errs || public.reg_err_item('/data/final_value', 'required',
      'The final-account setting is on: closing needs the final value, the handover certificate and the as-built reference.');
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS b_delay_recovery_rules ON public.register_records;
CREATE TRIGGER b_delay_recovery_rules BEFORE INSERT OR UPDATE OF data, state ON public.register_records
  FOR EACH ROW WHEN (NEW.register_key = 'delay_recovery') EXECUTE FUNCTION public.construction_rules();

DROP TRIGGER IF EXISTS b_construction_claims_rules ON public.register_records;
CREATE TRIGGER b_construction_claims_rules BEFORE INSERT OR UPDATE OF data, state ON public.register_records
  FOR EACH ROW WHEN (NEW.register_key = 'construction_claims') EXECUTE FUNCTION public.construction_rules();

DROP TRIGGER IF EXISTS b_eot_requests_rules ON public.register_records;
CREATE TRIGGER b_eot_requests_rules BEFORE INSERT OR UPDATE OF data, state ON public.register_records
  FOR EACH ROW WHEN (NEW.register_key = 'eot_requests') EXECUTE FUNCTION public.construction_rules();

DROP TRIGGER IF EXISTS b_hse_actions_rules ON public.register_records;
CREATE TRIGGER b_hse_actions_rules BEFORE INSERT OR UPDATE OF data, state ON public.register_records
  FOR EACH ROW WHEN (NEW.register_key = 'hse_actions') EXECUTE FUNCTION public.construction_rules();

DROP TRIGGER IF EXISTS b_final_account_rules ON public.register_records;
CREATE TRIGGER b_final_account_rules BEFORE INSERT OR UPDATE OF data, state ON public.register_records
  FOR EACH ROW WHEN (NEW.register_key = 'final_account') EXECUTE FUNCTION public.construction_rules();

DO $$
DECLARE def text;
  add text := E'\n    (''delay_recovery'', ''registers'', ''project'', 310, ''Delay Recovery Plans'', ''خطط استرداد التأخير'', ''{sites}''::text[]),\n    (''construction_claims'', ''registers'', ''project'', 311, ''Construction Claims'', ''مطالبات الإنشاءات'', ''{sites}''::text[]),\n    (''eot_requests'', ''registers'', ''project'', 312, ''Extension of Time (EOT)'', ''تمديد مدة التنفيذ'', ''{sites}''::text[]),\n    (''hse_actions'', ''registers'', ''project'', 313, ''HSE Actions'', ''إجراءات السلامة والصحة والبيئة'', ''{sites}''::text[]),\n    (''final_account'', ''registers'', ''project'', 314, ''Final Account and Handover'', ''الحساب الختامي والتسليم'', ''{sites}''::text[]),';
BEGIN
  def := pg_get_functiondef('public.data_reset_parts()'::regprocedure);
  IF position('''delay_recovery''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_parts() has no tools_equipment row to patch'; END IF;
    EXECUTE regexp_replace(def, E'(\\n    \\(''tools_equipment'',[^\\n]*)', E'\\1' || add);
  END IF;
END $$;
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_register_part(text)'::regprocedure);
  IF position('''delay_recovery''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_register_part() has no tools_equipment key to patch'; END IF;
    EXECUTE regexp_replace(def, '''tools_equipment''', '''tools_equipment'', ''delay_recovery'', ''construction_claims'', ''eot_requests'', ''hse_actions'', ''final_account''');
  END IF;
END $$;

-- Starter gallery entries, appended once (existing entries are kept; the admin edits or disables them).
UPDATE public.settings
   SET value = jsonb_set(value, '{entries}',
         coalesce(value -> 'entries', '[]'::jsonb) || '[{"code": "construction_eot_notice", "title_en": "EOT notice letter", "title_ar": "خطاب إشعار تمديد", "desc_en": "Construction starter (9928); edit in Settings > Templates.", "desc_ar": "بداية إنشائية؛ تُعدَّل من الإعدادات.", "register_key": "eot_requests", "data": {"title": "Notice of delay event and intention to claim extension of time", "status": "Draft"}, "enabled": true}, {"code": "construction_claim_notice", "title_en": "Claim notice letter", "title_ar": "خطاب إشعار مطالبة", "desc_en": "Construction starter (9928); edit in Settings > Templates.", "desc_ar": "بداية إنشائية؛ تُعدَّل من الإعدادات.", "register_key": "construction_claims", "data": {"title": "Notice of claim", "status": "Draft"}, "enabled": true}, {"code": "construction_delay_recovery", "title_en": "Delay recovery plan starter", "title_ar": "بداية خطة استرداد تأخير", "desc_en": "Construction starter (9928); edit in Settings > Templates.", "desc_ar": "بداية إنشائية؛ تُعدَّل من الإعدادات.", "register_key": "delay_recovery", "data": {"title": "Delay recovery plan", "status": "Draft"}, "enabled": true}, {"code": "construction_hse_action", "title_en": "HSE corrective action starter", "title_ar": "بداية إجراء سلامة تصحيحي", "desc_en": "Construction starter (9928); edit in Settings > Templates.", "desc_ar": "بداية إنشائية؛ تُعدَّل من الإعدادات.", "register_key": "hse_actions", "data": {"title": "HSE corrective action", "status": "Draft"}, "enabled": true}, {"code": "construction_final_account", "title_en": "Final account and handover starter", "title_ar": "بداية حساب ختامي وتسليم", "desc_en": "Construction starter (9928); edit in Settings > Templates.", "desc_ar": "بداية إنشائية؛ تُعدَّل من الإعدادات.", "register_key": "final_account", "data": {"title": "Final account and handover", "status": "Draft"}, "enabled": true}]'::jsonb),
       updated_at = now()
 WHERE key = 'templates.gallery'
   AND NOT (value -> 'entries' @> '[{"code": "construction_eot_notice"}]'::jsonb);


INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('construction_registers_applied', 'workflow', NULL, jsonb_build_object('migration', 9928, 'note', 'Delay recovery, claims, EOT, HSE actions, final account and handover registers with construction settings and starters.'),
        'Global-comparison gaps (migration 9928): Delay recovery, claims, EOT, HSE actions, final account and handover registers with construction settings and starters.');

