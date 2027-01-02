-- 8102_corrective_work_orders: Field Work Orders (ISDP-02) with explicit subcontractor chain and per-work-order ESAR acceptance (ISDP-03).
-- Additive only: no existing table, function, grant or permission changes. Governed register on the register engine:
-- approval levels (executor entry L1, independent verifier/approver L2), audit, region scope, Matrix permissions,
-- declared links, template, nav, data-reset part, expiry/SLA radar and central notifications come from existing engines.
-- No grant is seeded (no permission widening); external activation stays off by default.
-- Settings: lists below are editable in Settings > Dropdown lists; policy lives in register_definitions.rules.work_orders
-- (SLA hours per priority, evidence / independent verifier / ESAR / subcontractor-approval / qualification+insurance /
-- performance-evaluation / payment gates, credential warn days, AI draft switch);
-- SLA lead days live in the expiry.radar setting. Links: project/site via the site scope, task_code, quality, contractors
-- (main contractor and subcontractor), contract_boq, procurement (PR/PO), invoices (payments), acceptance_tests, warehouse.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('CwoStatus', 'Work order status', 'حالة أمر العمل', false, 'pending', false, 'Work order status list for corrective_work_orders (Settings > Dropdown lists).'),
  ('CwoPriority', 'Work order priority', 'أولوية أمر العمل', false, 'pending', false, 'Work order priority list for corrective_work_orders (Settings > Dropdown lists).'),
  ('CwoSource', 'Report source', 'مصدر البلاغ', false, 'pending', false, 'Report source list for corrective_work_orders (Settings > Dropdown lists).'),
  ('CwoType', 'Work order type', 'نوع أمر العمل', false, 'pending', false, 'Field work order type (ISDP-02).'),
  ('CwoExecutor', 'Executor type', 'نوع المنفذ', false, 'pending', false, 'Who executes: internal team, main contractor or subcontractor (ISDP-03).'),
  ('CwoVerify', 'Verification result', 'نتيجة التحقق', false, 'pending', false, 'Independent verification result (ISDP-02).'),
  ('CwoEsar', 'ESAR result', 'نتيجة قبول ESAR', false, 'pending', false, 'Electronic site acceptance (ESAR) result per work order (ISDP-03).'),
  ('CwoPayState', 'Payment state', 'حالة الدفع', false, 'pending', false, 'Budget / payment state of the work order (ISDP-03).'),
  ('CwoPerf', 'Subcontractor performance rating', 'تقييم أداء مقاول الباطن', false, 'pending', false, 'Explicit subcontractor performance evaluation rating (ISDP-03).')
ON CONFLICT (code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('CwoStatus', 'Reported', 'Reported', 'مُبلَّغ', 10),
  ('CwoStatus', 'Triaged', 'Triaged', 'مُفرز', 20),
  ('CwoStatus', 'Assigned', 'Assigned', 'مُسند', 30),
  ('CwoStatus', 'InProgress', 'In progress', 'قيد التنفيذ', 40),
  ('CwoStatus', 'WaitingParts', 'Waiting for parts', 'بانتظار القطع', 50),
  ('CwoStatus', 'Resolved', 'Resolved', 'تم الإصلاح', 60),
  ('CwoStatus', 'Verified', 'Verified', 'تم التحقق', 65),
  ('CwoStatus', 'Closed', 'Closed', 'مغلق', 70),
  ('CwoStatus', 'Reopened', 'Reopened', 'أُعيد فتحه', 80),
  ('CwoStatus', 'Cancelled', 'Cancelled', 'ملغى', 90),
  ('CwoPriority', 'Critical', 'Critical', 'حرجة', 10),
  ('CwoPriority', 'High', 'High', 'عالية', 20),
  ('CwoPriority', 'Medium', 'Medium', 'متوسطة', 30),
  ('CwoPriority', 'Low', 'Low', 'منخفضة', 40),
  ('CwoSource', 'Breakdown', 'Breakdown / break-fix', 'عطل', 10),
  ('CwoSource', 'Inspection', 'Inspection', 'تفتيش', 20),
  ('CwoSource', 'Defect', 'Defect / snag', 'عيب', 30),
  ('CwoSource', 'Alarm', 'Alarm', 'إنذار', 40),
  ('CwoSource', 'Planned', 'Planned work', 'عمل مخطط', 45),
  ('CwoSource', 'Other', 'Other', 'أخرى', 50),
  ('CwoType', 'Corrective', 'Corrective', 'تصحيحي', 10),
  ('CwoType', 'Preventive', 'Preventive', 'وقائي', 20),
  ('CwoType', 'Installation', 'Installation', 'تركيب', 30),
  ('CwoType', 'Inspection', 'Inspection', 'تفتيش', 40),
  ('CwoType', 'Emergency', 'Emergency', 'طارئ', 50),
  ('CwoExecutor', 'Internal', 'Internal team', 'فريق داخلي', 10),
  ('CwoExecutor', 'MainContractor', 'Main contractor', 'مقاول رئيسي', 20),
  ('CwoExecutor', 'Subcontractor', 'Subcontractor', 'مقاول باطن', 30),
  ('CwoVerify', 'Pending', 'Pending', 'قيد التحقق', 10),
  ('CwoVerify', 'Passed', 'Passed', 'ناجح', 20),
  ('CwoVerify', 'Failed', 'Failed', 'فاشل', 30),
  ('CwoEsar', 'Pending', 'Pending', 'قيد القبول', 10),
  ('CwoEsar', 'Accepted', 'Accepted', 'مقبول', 20),
  ('CwoEsar', 'ConditionallyAccepted', 'Conditionally accepted', 'مقبول مشروطًا', 30),
  ('CwoEsar', 'Rejected', 'Rejected', 'مرفوض', 40),
  ('CwoPayState', 'NotClaimed', 'Not claimed', 'غير مطالب به', 10),
  ('CwoPayState', 'Claimed', 'Claimed', 'تمت المطالبة', 20),
  ('CwoPayState', 'Approved', 'Approved for payment', 'معتمد للدفع', 30),
  ('CwoPayState', 'Paid', 'Paid', 'مدفوع', 40),
  ('CwoPayState', 'Withheld', 'Withheld', 'محتجَز', 50),
  ('CwoPerf', 'Excellent', 'Excellent', 'ممتاز', 10),
  ('CwoPerf', 'Good', 'Good', 'جيد', 20),
  ('CwoPerf', 'Fair', 'Fair', 'مقبول', 30),
  ('CwoPerf', 'Poor', 'Poor', 'ضعيف', 40)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO register_definitions (register_key, name_en, name_ar, module_key, kind, site_scoped, multiple_per_site, record_types, approval_levels, rules, enabled, sort_order) VALUES
  ('corrective_work_orders', 'Field Work Orders', 'أوامر العمل الميدانية', 'corrective_work_orders', 'register', true, true, ARRAY[]::text[], 2,
   '{"currency":"LYD","work_orders":{"enabled":true,"sla_hours":{"Critical":4,"High":24,"Medium":72,"Low":168},"require_evidence_on_close":true,"require_before_evidence_on_close":true,"require_gps_on_close":true,"require_offline_capture_on_close":true,"require_independent_verifier":true,"require_esar_on_close":true,"subcontractor_requires_approval":true,"max_subcontract_tier":2,"require_subcontractor_qualification":true,"require_subcontractor_insurance":true,"block_expired_subcontractor_credentials":true,"credential_expiry_warn_days":30,"require_performance_evaluation_on_close":true,"low_performance_threshold":60,"payment_requires_esar":true,"budget_overrun_blocks_payment":true,"ai_draft_enabled":false}}'::jsonb, true, 222)
ON CONFLICT (register_key) DO NOTHING;

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('corrective_work_orders', 'wo_no', 'Work Order No.', 'رقم أمر العمل', 'text', true, false, false, NULL, true, 'Report', 10, NULL),
  ('corrective_work_orders', 'title', 'Title', 'العنوان', 'text', true, false, false, NULL, true, 'Report', 20, NULL),
  ('corrective_work_orders', 'description', 'Description', 'الوصف', 'text', false, false, false, NULL, false, 'Report', 30, NULL),
  ('corrective_work_orders', 'work_type', 'Work Type', 'نوع العمل', 'list_code', false, false, false, NULL, true, 'Report', 35, 'CwoType'),
  ('corrective_work_orders', 'source', 'Source', 'المصدر', 'list_code', true, false, false, NULL, true, 'Report', 40, 'CwoSource'),
  ('corrective_work_orders', 'priority', 'Priority', 'الأولوية', 'list_code', true, false, false, NULL, true, 'Triage', 50, 'CwoPriority'),
  ('corrective_work_orders', 'status', 'Status', 'الحالة', 'list_code', true, false, false, NULL, true, 'Triage', 60, 'CwoStatus'),
  ('corrective_work_orders', 'reported_date', 'Reported Date', 'تاريخ البلاغ', 'date', true, false, false, NULL, true, 'Report', 70, NULL),
  ('corrective_work_orders', 'triage_date', 'Triage Date', 'تاريخ الفرز', 'date', false, false, false, NULL, false, 'Triage', 80, NULL),
  ('corrective_work_orders', 'sla_due_date', 'SLA Due Date', 'تاريخ استحقاق SLA', 'date', false, false, false, NULL, true, 'Triage', 90, NULL),
  ('corrective_work_orders', 'planned_start', 'Planned Start', 'البدء المخطط', 'date', false, false, false, NULL, false, 'Schedule', 92, NULL),
  ('corrective_work_orders', 'planned_end', 'Planned End', 'الانتهاء المخطط', 'date', false, false, false, NULL, true, 'Schedule', 94, NULL),
  ('corrective_work_orders', 'actual_start', 'Actual Start', 'البدء الفعلي', 'date', false, true, false, NULL, false, 'Schedule', 96, NULL),
  ('corrective_work_orders', 'actual_end', 'Actual End', 'الانتهاء الفعلي', 'date', false, true, false, NULL, true, 'Schedule', 98, NULL),
  ('corrective_work_orders', 'assignee_ref', 'Assignee Ref.', 'مرجع المُسند إليه', 'text', false, false, false, NULL, true, 'Assignment', 100, NULL),
  ('corrective_work_orders', 'executor_type', 'Executor Type', 'نوع المنفذ', 'list_code', false, false, false, NULL, true, 'Assignment', 102, 'CwoExecutor'),
  ('corrective_work_orders', 'executor_ref', 'Executor Ref.', 'مرجع المنفذ', 'text', false, false, false, NULL, true, 'Assignment', 104, NULL),
  ('corrective_work_orders', 'verifier_ref', 'Independent Verifier Ref.', 'مرجع المحقق المستقل', 'text', false, false, false, NULL, true, 'Verification', 106, NULL),
  ('corrective_work_orders', 'verification_result', 'Verification Result', 'نتيجة التحقق', 'list_code', false, false, false, NULL, true, 'Verification', 108, 'CwoVerify'),
  ('corrective_work_orders', 'verification_date', 'Verification Date', 'تاريخ التحقق', 'date', false, true, false, NULL, false, 'Verification', 109, NULL),
  ('corrective_work_orders', 'task_code', 'Task Code', 'رمز المهمة', 'text', false, false, false, NULL, true, 'Links', 110, NULL),
  ('corrective_work_orders', 'asset_ref', 'Asset Ref.', 'مرجع الأصل', 'text', false, false, false, NULL, true, 'Links', 111, NULL),
  ('corrective_work_orders', 'defect_record_id', 'Defect / Quality Record', 'سجل العيب / الجودة', 'text', false, false, false, NULL, true, 'Links', 120, NULL),
  ('corrective_work_orders', 'contractor_record_id', 'Main Contractor', 'المقاول الرئيسي', 'text', false, false, false, NULL, true, 'Subcontract', 130, NULL),
  ('corrective_work_orders', 'subcontractor_record_id', 'Subcontractor', 'مقاول الباطن', 'text', false, false, false, NULL, true, 'Subcontract', 132, NULL),
  ('corrective_work_orders', 'subcontract_tier', 'Subcontract Tier', 'مستوى التعاقد من الباطن', 'number', false, false, false, NULL, true, 'Subcontract', 134, NULL),
  ('corrective_work_orders', 'subcontract_approval_ref', 'Subcontract Approval Ref.', 'مرجع اعتماد مقاول الباطن', 'text', false, false, false, NULL, false, 'Subcontract', 136, NULL),
  ('corrective_work_orders', 'flow_down_terms', 'Flow-Down Terms', 'شروط الإحالة للمقاول الباطن', 'text', false, false, false, NULL, false, 'Subcontract', 138, NULL),
  ('corrective_work_orders', 'subcontractor_qualification_ref', 'Subcontractor Qualification Ref.', 'مرجع تأهيل مقاول الباطن', 'text', false, false, false, NULL, true, 'Subcontract', 140, NULL),
  ('corrective_work_orders', 'subcontractor_qualification_expiry', 'Qualification Expiry', 'انتهاء التأهيل', 'date', false, false, false, NULL, true, 'Subcontract', 142, NULL),
  ('corrective_work_orders', 'subcontractor_insurance_ref', 'Subcontractor Insurance Ref.', 'مرجع تأمين مقاول الباطن', 'text', false, false, false, NULL, true, 'Subcontract', 144, NULL),
  ('corrective_work_orders', 'subcontractor_insurance_expiry', 'Insurance Expiry', 'انتهاء التأمين', 'date', false, false, false, NULL, true, 'Subcontract', 146, NULL),
  ('corrective_work_orders', 'subcontractor_performance_score', 'Performance Score (0-100)', 'درجة الأداء (0-100)', 'number', false, false, false, NULL, true, 'Subcontractor Performance', 148, NULL),
  ('corrective_work_orders', 'subcontractor_performance_rating', 'Performance Rating', 'تقييم الأداء', 'list_code', false, false, false, NULL, true, 'Subcontractor Performance', 150, 'CwoPerf'),
  ('corrective_work_orders', 'subcontractor_performance_evaluator_ref', 'Performance Evaluator Ref.', 'مرجع مقيّم الأداء', 'text', false, false, false, NULL, true, 'Subcontractor Performance', 152, NULL),
  ('corrective_work_orders', 'subcontractor_performance_date', 'Performance Evaluation Date', 'تاريخ تقييم الأداء', 'date', false, true, false, NULL, true, 'Subcontractor Performance', 154, NULL),
  ('corrective_work_orders', 'subcontractor_performance_notes', 'Performance Evaluation Notes', 'ملاحظات تقييم الأداء', 'text', false, false, false, NULL, false, 'Subcontractor Performance', 156, NULL),
  ('corrective_work_orders', 'subcontractor_performance_evidence_ref', 'Performance Evidence Ref.', 'مرجع دليل تقييم الأداء', 'text', false, false, false, NULL, false, 'Subcontractor Performance', 158, NULL),
  ('corrective_work_orders', 'contract_boq_record_id', 'Contract / BOQ Line', 'العقد / بند الكميات', 'text', false, false, false, NULL, true, 'Contract', 160, NULL),
  ('corrective_work_orders', 'contract_ref', 'Contract Ref.', 'مرجع العقد', 'text', false, false, false, NULL, true, 'Contract', 162, NULL),
  ('corrective_work_orders', 'procurement_record_id', 'PR / PO (Procurement)', 'طلب / أمر شراء', 'text', false, false, false, NULL, true, 'Contract', 164, NULL),
  ('corrective_work_orders', 'pr_no', 'PR No.', 'رقم طلب الشراء', 'text', false, false, false, NULL, true, 'Contract', 166, NULL),
  ('corrective_work_orders', 'po_no', 'PO No.', 'رقم أمر الشراء', 'text', false, false, false, NULL, true, 'Contract', 168, NULL),
  ('corrective_work_orders', 'warehouse_record_id', 'Materials / Warehouse Record', 'سجل المواد / المستودع', 'text', false, false, false, NULL, false, 'Materials', 170, NULL),
  ('corrective_work_orders', 'spare_parts', 'Spare Parts', 'قطع الغيار', 'text', false, false, false, NULL, false, 'Materials', 172, NULL),
  ('corrective_work_orders', 'budget_amount', 'Budget Amount', 'مبلغ الميزانية', 'number', false, false, false, NULL, true, 'Cost', 180, NULL),
  ('corrective_work_orders', 'parts_cost', 'Parts Cost', 'تكلفة القطع', 'number', false, false, false, NULL, false, 'Cost', 182, NULL),
  ('corrective_work_orders', 'labour_cost', 'Labour Cost', 'تكلفة العمالة', 'number', false, false, false, NULL, false, 'Cost', 184, NULL),
  ('corrective_work_orders', 'total_cost', 'Total Cost', 'التكلفة الإجمالية', 'number', false, false, false, NULL, true, 'Cost', 186, NULL),
  ('corrective_work_orders', 'claimed_amount', 'Claimed Amount', 'المبلغ المطالب به', 'number', false, false, false, NULL, true, 'Payment', 188, NULL),
  ('corrective_work_orders', 'paid_amount', 'Paid Amount', 'المبلغ المدفوع', 'number', false, true, false, NULL, true, 'Payment', 190, NULL),
  ('corrective_work_orders', 'payment_state', 'Payment State', 'حالة الدفع', 'list_code', false, false, false, NULL, true, 'Payment', 192, 'CwoPayState'),
  ('corrective_work_orders', 'invoice_record_id', 'Invoice / Payment Record', 'سجل الفاتورة / الدفع', 'text', false, false, false, NULL, false, 'Payment', 194, NULL),
  ('corrective_work_orders', 'esar_no', 'ESAR No.', 'رقم ESAR', 'text', false, false, false, NULL, true, 'ESAR', 200, NULL),
  ('corrective_work_orders', 'esar_result', 'ESAR Result', 'نتيجة ESAR', 'list_code', false, false, false, NULL, true, 'ESAR', 202, 'CwoEsar'),
  ('corrective_work_orders', 'esar_date', 'ESAR Date', 'تاريخ ESAR', 'date', false, true, false, NULL, true, 'ESAR', 204, NULL),
  ('corrective_work_orders', 'esar_acceptor_ref', 'ESAR Acceptor Ref.', 'مرجع قابل ESAR', 'text', false, false, false, NULL, true, 'ESAR', 206, NULL),
  ('corrective_work_orders', 'acceptance_record_id', 'Acceptance Test Record', 'سجل اختبار القبول', 'text', false, false, false, NULL, false, 'ESAR', 208, NULL),
  ('corrective_work_orders', 'before_evidence', 'Before Evidence', 'دليل قبل التنفيذ', 'text', false, false, false, NULL, false, 'Evidence', 210, NULL),
  ('corrective_work_orders', 'closure_evidence', 'Closure Evidence', 'دليل الإغلاق', 'text', false, false, false, NULL, false, 'Evidence', 212, NULL),
  ('corrective_work_orders', 'gps_lat', 'GPS Latitude', 'خط العرض', 'number', false, false, false, NULL, false, 'Evidence', 214, NULL),
  ('corrective_work_orders', 'gps_lng', 'GPS Longitude', 'خط الطول', 'number', false, false, false, NULL, false, 'Evidence', 216, NULL),
  ('corrective_work_orders', 'offline_captured_at', 'Offline Captured At', 'وقت الالتقاط دون اتصال', 'text', false, false, false, NULL, false, 'Evidence', 218, NULL),
  ('corrective_work_orders', 'closed_date', 'Closed Date', 'تاريخ الإغلاق', 'date', false, true, false, NULL, false, 'Closure', 220, NULL),
  ('corrective_work_orders', 'recurrence_of', 'Recurrence Of (work order no.)', 'تكرار لأمر العمل', 'text', false, false, false, NULL, false, 'Closure', 230, NULL),
  ('corrective_work_orders', 'recurrence_count', 'Recurrence Count', 'عدد التكرار', 'number', false, false, false, NULL, false, 'Closure', 240, NULL),
  ('corrective_work_orders', 'remark', 'Remark', 'ملاحظات', 'text', false, false, false, NULL, false, 'Remark', 250, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_sections (register_key, name_en, name_ar, sort_order)
SELECT v.register_key, v.name_en, v.name_ar, v.sort_order
  FROM (VALUES
    ('corrective_work_orders', 'Report', 'البلاغ', 10),
    ('corrective_work_orders', 'Triage', 'الفرز', 20),
    ('corrective_work_orders', 'Schedule', 'الجدولة', 25),
    ('corrective_work_orders', 'Assignment', 'الإسناد', 30),
    ('corrective_work_orders', 'Verification', 'التحقق المستقل', 35),
    ('corrective_work_orders', 'Links', 'الروابط', 40),
    ('corrective_work_orders', 'Subcontract', 'مقاول الباطن', 45),
    ('corrective_work_orders', 'Subcontractor Performance', 'أداء مقاول الباطن', 47),
    ('corrective_work_orders', 'Contract', 'العقد والشراء', 50),
    ('corrective_work_orders', 'Materials', 'المواد', 55),
    ('corrective_work_orders', 'Cost', 'التكلفة', 60),
    ('corrective_work_orders', 'Payment', 'الدفعات', 65),
    ('corrective_work_orders', 'ESAR', 'قبول ESAR', 70),
    ('corrective_work_orders', 'Evidence', 'الأدلة', 75),
    ('corrective_work_orders', 'Closure', 'الإغلاق', 80),
    ('corrective_work_orders', 'Remark', 'ملاحظة', 90)) AS v(register_key, name_en, name_ar, sort_order)
 WHERE NOT EXISTS (SELECT 1 FROM register_sections s WHERE s.register_key = v.register_key AND s.name_en = v.name_en);

INSERT INTO template_definitions (template_id, name, name_ar, target_entity, kind, register_key, module_key, custom_entity, match_keys, sort_order)
SELECT 'TPL-CORRECTIVE-WORK-ORDERS', r.name_en, r.name_ar, r.register_key, 'register', r.register_key, r.module_key, NULL, '[["wo_no"]]'::jsonb, r.sort_order
FROM register_definitions r WHERE r.register_key = 'corrective_work_orders'
ON CONFLICT (template_id) DO NOTHING;
SELECT tpl_sync_all();

INSERT INTO nav_item_catalogue (key, default_group, ord, added_in)
VALUES ('corrective_work_orders', 'registers', 44, '8102')
ON CONFLICT (key) DO NOTHING;

-- Declared links (enforce = false until the orphan check, like the older links); skipped if the target is not installed.
INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT v.* FROM (VALUES
  ('corrective_work_orders', 'defect_record_id', 'quality', NULL::text, true, ARRAY['code', 'name']::text[], false, 500),
  ('corrective_work_orders', 'contractor_record_id', 'contractors', NULL::text, false, ARRAY['contractor_name', 'team_name']::text[], false, 501),
  ('corrective_work_orders', 'subcontractor_record_id', 'contractors', NULL::text, false, ARRAY['contractor_name', 'team_name']::text[], false, 502),
  ('corrective_work_orders', 'contract_boq_record_id', 'contract_boq', NULL::text, false, ARRAY['boq_no', 'item_desc']::text[], false, 503),
  ('corrective_work_orders', 'procurement_record_id', 'procurement', NULL::text, false, ARRAY['po_wo_no', 'pr_no']::text[], false, 504),
  ('corrective_work_orders', 'invoice_record_id', 'invoices', NULL::text, true, ARRAY['invoice_no', 'supplier']::text[], false, 505),
  ('corrective_work_orders', 'acceptance_record_id', 'acceptance_tests', NULL::text, true, ARRAY['test_no', 'test_type']::text[], false, 506),
  ('corrective_work_orders', 'warehouse_record_id', 'warehouse', NULL::text, false, ARRAY['doc_no']::text[], false, 507)) AS v(register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
 WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.target_register)
ON CONFLICT (register_key, field_code) DO NOTHING;

DO $$
DECLARE def text;
  add text := E'\n    (''corrective_work_orders'', ''registers'', ''project'', 300, ''Field Work Orders'', ''أوامر العمل الميدانية'', ''{sites}''::text[]),';
BEGIN
  def := pg_get_functiondef('public.data_reset_parts()'::regprocedure);
  IF position('''corrective_work_orders''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_parts() has no tools_equipment row to patch'; END IF;
    EXECUTE regexp_replace(def, E'(\\n    \\(''tools_equipment'',[^\\n]*)', E'\\1' || add);
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_register_part(text)'::regprocedure);
  IF position('''corrective_work_orders''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_register_part() has no tools_equipment key to patch'; END IF;
    EXECUTE regexp_replace(def, '''tools_equipment''', '''tools_equipment'', ''corrective_work_orders''');
  END IF;
END $$;

-- SLA + subcontractor credential alerting through the central expiry radar / notification centre
-- (lead days, recipients, repeat and overdue editable in Settings > Alerts > Expiry radar).
-- One entry per date field: <register>#<field>. Qualification and insurance expiry warn
-- 30/14/7/1 days ahead, repeat weekly and once overdue up to 30 days; recipients are the
-- Matrix holders plus the record creator, each only with existing record access.
UPDATE settings
   SET value = jsonb_set(value, '{registers,corrective_work_orders}', '{"field": "sla_due_date", "lead_days": [7, 3, 1]}'::jsonb, true)
 WHERE key = 'expiry.radar' AND jsonb_typeof(value -> 'registers') = 'object' AND NOT (value -> 'registers' ? 'corrective_work_orders');

UPDATE settings
   SET value = jsonb_set(value, '{registers,corrective_work_orders#subcontractor_qualification_expiry}',
     '{"field": "subcontractor_qualification_expiry", "lead_days": [30, 14, 7, 1], "enabled": true, "recipients": "both", "repeat_days": 7, "overdue_days": 30}'::jsonb, true)
 WHERE key = 'expiry.radar' AND jsonb_typeof(value -> 'registers') = 'object'
   AND NOT (value -> 'registers' ? 'corrective_work_orders#subcontractor_qualification_expiry');

UPDATE settings
   SET value = jsonb_set(value, '{registers,corrective_work_orders#subcontractor_insurance_expiry}',
     '{"field": "subcontractor_insurance_expiry", "lead_days": [30, 14, 7, 1], "enabled": true, "recipients": "both", "repeat_days": 7, "overdue_days": 30}'::jsonb, true)
 WHERE key = 'expiry.radar' AND jsonb_typeof(value -> 'registers') = 'object'
   AND NOT (value -> 'registers' ? 'corrective_work_orders#subcontractor_insurance_expiry');
