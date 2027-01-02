-- 9415_alert_rule_starters: one OFF starter rule for every alert-rule kind (AUTO-3070-GAPS G1; contract 0.15.9415).
-- Mirror: db/sql/9415_alert_rule_starters.sql (kept identical to prisma/migrations/9415_alert_rule_starters/migration.sql).
--
-- The eighteen kinds of the generic alert rules (0342 and its follow-ups: 0348, 0408, 0475, 0650, 0672, 0700, 0801, 1083,
-- 1086, 1477, 8035, 4250 wiki_verification_due) ship with no rule at all, so every kind stays silent until an admin writes the first rule by hand. This
-- seeds one starter per kind, the starters convention of the automation builder (8026): every starter ships OFF
-- (enabled = false), carries English and Arabic templates, and is written as the internal System actor (system_user_id(),
-- 1368), so nobody who signs in is named as its author. A starter is a normal alert rule afterwards: a System Admin switches
-- it on, edits or deletes it in Settings, and the change is kept - the insert is ON CONFLICT (code) DO NOTHING, so a rule
-- that already exists, even edited, is never touched.
--
-- The idle and data-completeness defaults of the 3800 line stay with that line: the record_idle starter here covers one main
-- register (issues), and the data_gaps kind itself arrives with its own carrier, so this migration adds no kind.
--
-- Notifications only: no table, no kind, no function, no grant, no reset-plan change. A rule that is OFF does nothing.

INSERT INTO public.alert_rules (code, kind, params, audience, title_en, title_ar, body_en, body_ar, link, enabled, created_by, updated_by) VALUES
  ('starter-advance-unsettled', 'advance_unsettled', '{"days":30}', '{"type":"module","module":"financial_advances"}',
   'Advance still open: {{record}}', 'عهدة ما زالت مفتوحة: {{record}}',
   'Advance {{record}} has been {{state}} for {{days}} days since disbursement and is not settled.',
   'العهدة {{record}} في حالة {{state}} منذ {{days}} يومًا على الصرف ولم تُسوَّ.',
   NULL, false, public.system_user_id(), public.system_user_id()),
  ('starter-company-doc-expiry', 'company_doc_expiry', '{}', '{"type":"system_admin"}',
   'Company document expiring: {{company}}', 'مستند شركة يقترب انتهاؤه: {{company}}',
   'The {{type}} of {{company}} expires on {{date}} ({{days}} days).',
   'تنتهي صلاحية {{type}} الخاص بـ {{company}} في {{date}} ({{days}} يومًا).',
   NULL, false, public.system_user_id(), public.system_user_id()),
  ('starter-contractor-rejection-spike', 'contractor_rejection_spike', '{}', '{"type":"system_admin"}',
   'Rejection spike: {{contractor}}', 'ارتفاع مرتجعات: {{contractor}}',
   '{{contractor}} had {{count}} returned tasks in {{days}} days against {{previous}} in the period before.',
   'لدى {{contractor}} عدد {{count}} مهام مرتجعة خلال {{days}} يومًا مقابل {{previous}} في الفترة السابقة.',
   NULL, false, public.system_user_id(), public.system_user_id()),
  ('starter-date-approaching', 'date_approaching', '{"register_key":"contractors","date_field":"contract_end","days_before":30}', '{"type":"module","module":"contractors"}',
   '{{field}} approaching: {{record}}', '{{field}} يقترب: {{record}}',
   '{{record}} ({{register}}): {{field}} falls on {{due}} ({{days}} days left).',
   '{{record}} ({{register}}): {{field}} يحل في {{due}} (تبقى {{days}} يومًا).',
   NULL, false, public.system_user_id(), public.system_user_id()),
  ('starter-dlp-ending', 'dlp_ending', '{}', '{"type":"system_admin"}',
   'DLP ending: {{site}}', 'نهاية فترة العيوب: {{site}}',
   'The warranty / DLP of {{site}} ({{region}}) ends on {{date}} ({{days}} days, task {{task}}).',
   'تنتهي فترة الضمان / العيوب لموقع {{site}} ({{region}}) في {{date}} ({{days}} يومًا، مهمة {{task}}).',
   NULL, false, public.system_user_id(), public.system_user_id()),
  ('starter-invoice-due-soon', 'invoice_due_soon', '{"days":7}', '{"type":"module","module":"invoices"}',
   'Invoice due soon: {{record}}', 'فاتورة يقترب استحقاقها: {{record}}',
   'Invoice {{record}} is due on {{due}} ({{days}} days).',
   'الفاتورة {{record}} تستحق في {{due}} ({{days}} يومًا).',
   NULL, false, public.system_user_id(), public.system_user_id()),
  ('starter-kpi-threshold', 'kpi_threshold', '{"kpi":"stale_tasks","op":"above","value":10}', '{"type":"system_admin"}',
   'KPI over threshold: {{kpi}}', 'مؤشر تجاوز الحد: {{kpi}}',
   '{{kpi}} is {{value}}, over the rule threshold {{threshold}}.',
   '{{kpi}} الآن {{value}}، متجاوزًا حد القاعدة {{threshold}}.',
   NULL, false, public.system_user_id(), public.system_user_id()),
  ('starter-link-conflict', 'link_conflict', '{}', '{"type":"system_admin"}',
   'Link conflicts in {{register}}', 'تعارض روابط في {{register}}',
   '{{count}} approved rows of {{register}}.{{field}} link to a {{target}} record that is still open.',
   '{{count}} صفًا معتمدًا في {{register}}.{{field}} يرتبط بسجل {{target}} ما زال مفتوحًا.',
   NULL, false, public.system_user_id(), public.system_user_id()),
  ('starter-link-empty', 'link_empty', '{}', '{"type":"system_admin"}',
   'Unfilled links in {{register}}', 'روابط غير معبأة في {{register}}',
   '{{count}} records of {{register}} have {{field}} ({{target}}) still empty.',
   '{{count}} سجلًا في {{register}} ما زال حقل {{field}} ({{target}}) فيها فارغًا.',
   NULL, false, public.system_user_id(), public.system_user_id()),
  ('starter-link-orphans', 'link_orphans', '{}', '{"type":"system_admin"}',
   'Dangling links in {{register}}', 'روابط معلقة في {{register}}',
   '{{count}} rows of {{register}}.{{field}} point at a {{target}} record that no longer exists.',
   '{{count}} صفًا في {{register}}.{{field}} يشير إلى سجل {{target}} لم يعد موجودًا.',
   '/admin/settings/alerts/rules', false, public.system_user_id(), public.system_user_id()),
  ('starter-record-idle', 'record_idle', '{"register_key":"issues","state":"entry","days":14}', '{"type":"module","module":"issues"}',
   'Record idle in {{register}}: {{record}}', 'سجل بلا حركة في {{register}}: {{record}}',
   '{{record}} ({{register}}) has been in {{state}} for at least {{days}} days.',
   '{{record}} ({{register}}) في حالة {{state}} منذ {{days}} يومًا على الأقل.',
   NULL, false, public.system_user_id(), public.system_user_id()),
  ('starter-region-progress-drop', 'region_progress_drop', '{}', '{"type":"system_admin"}',
   'Progress drop: {{region}}', 'تراجع التقدم: {{region}}',
   '{{region}} dropped from {{from}}% to {{to}}% ({{drop}} points) in {{days}} days.',
   'تراجعت {{region}} من {{from}}% إلى {{to}}% ({{drop}} نقطة) خلال {{days}} يومًا.',
   NULL, false, public.system_user_id(), public.system_user_id()),
  ('starter-result-failed', 'result_failed', '{"register_key":"quality","field_code":"result","fail_values":["Fail","Rejected"]}', '{"type":"module","module":"quality"}',
   'Failed result in {{register}}: {{record}}', 'نتيجة راسبة في {{register}}: {{record}}',
   '{{record}} ({{register}}) holds the result {{result}}. Raise the snag or issue.',
   '{{record}} ({{register}}) يحمل النتيجة {{result}}. ارفع الملاحظة أو المشكلة.',
   NULL, false, public.system_user_id(), public.system_user_id()),
  ('starter-sla-breach', 'sla_breach', '{}', '{"type":"module","module":"contractors"}',
   'SLA breach: {{party}}', 'تجاوز SLA: {{party}}',
   '{{party}} ({{type}}) has {{snags}} snags past their target date, {{days}} days late in all.',
   'لدى {{party}} ({{type}}) عدد {{snags}} ملاحظات تجاوزت تاريخها المستهدف بإجمالي {{days}} يومًا تأخيرًا.',
   NULL, false, public.system_user_id(), public.system_user_id()),
  ('starter-stock-below-reorder', 'stock_below_reorder', '{}', '{"type":"module","module":"warehouse"}',
   'Stock below reorder level: {{item}}', 'مخزون دون حد إعادة الطلب: {{item}}',
   'Item {{item}} has {{available}} available, at or under its reorder level {{level}}. Reorder quantity: {{qty}}.',
   'الصنف {{item}} المتاح منه {{available}}، عند حد إعادة الطلب {{level}} أو دونه. كمية إعادة الطلب: {{qty}}.',
   NULL, false, public.system_user_id(), public.system_user_id()),
  ('starter-stuck-site', 'stuck_site', '{}', '{"type":"system_admin"}',
   'Site not moving: {{site}}', 'موقع متوقف: {{site}}',
   '{{site}} ({{region}}) has open tasks and no change for {{days}} days.',
   '{{site}} ({{region}}) لديه مهام مفتوحة ولم يتغير منذ {{days}} يومًا.',
   NULL, false, public.system_user_id(), public.system_user_id()),
  ('starter-weekly-status', 'weekly_status_missing', '{}', '{"type":"system_admin"}',
   'Weekly status missing: {{region}}', 'التحديث الأسبوعي غير مسلّم: {{region}}',
   'No weekly status update for {{region}} for the week of {{week}}.',
   'لا يوجد تحديث أسبوعي للمنطقة {{region}} لأسبوع {{week}}.',
   '/status-updates', false, public.system_user_id(), public.system_user_id()),
  ('starter-wiki-verification-due', 'wiki_verification_due', '{"days_before":14}', '{"type":"system_admin"}',
   'Wiki page to re-verify: {{page}}', 'صفحة ويكي تحتاج إعادة تحقق: {{page}}',
   'The wiki page {{page}} is due for re-verification on {{due}} ({{days}} days left).',
   'صفحة الويكي {{page}} تستحق إعادة التحقق في {{due}} (متبقي {{days}} أيام).',
   '/wiki', false, public.system_user_id(), public.system_user_id())
ON CONFLICT (code) DO NOTHING;

-- The starters must pass the same params check the admin save applies; fail loudly here, not in the daily job.
DO $$
DECLARE r record; errs jsonb;
BEGIN
  FOR r IN SELECT * FROM public.alert_rules WHERE code LIKE 'starter-%' LOOP
    errs := public.alert_rule_params_errs(r.kind, r.params);
    IF errs <> '[]'::jsonb THEN RAISE EXCEPTION '9415: starter rule % (%) fails alert_rule_params_errs: %', r.code, r.kind, errs; END IF;
  END LOOP;
END $$;
