-- 8045_seed_alert_rules (P-31 / F5): the alert rules ship as a catalogue of kinds but the table ships empty, so no kind can fire until an admin writes a rule.
-- This seeds one rule per kind of the closed catalogue, ALL OFF (enabled false, unlocked, audience System Admin only; AUTO-G14 decision of 2026-12-05).
-- Notifications only, no record is written, no table, grant or permission change. Additive and idempotent: ON CONFLICT (code) DO NOTHING, so a rule an admin
-- already created under a seed code, and a later run of the 8011 seed (same codes), change nothing. Re-running never switches a rule on or resets an edit.
-- Mirror: db/sql/8045_seed_alert_rules.sql (kept byte-identical to prisma/migrations/8045_seed_alert_rules/migration.sql).
-- KINDS: the closed catalogue on main has 18 kinds (the kind list of alert-rules.service.ts, the table check and the alert_rules_run branches agree): weekly_status_missing,
--   record_idle, kpi_threshold, advance_unsettled, invoice_due_soon, link_orphans, sla_breach, link_empty, dlp_ending, result_failed, date_approaching, stock_below_reorder,
--   region_progress_drop, stuck_site, contractor_rejection_spike, link_conflict, company_doc_expiry and wiki_verification_due (added by 4250, which this runs after).
--   A new kind added later needs its own seed row.
-- created_by/updated_by is the System actor (fixed id of 1368, no sign-in), re-inserted idempotently so this migration does not depend on 1368 having run.
-- The params are the narrowest safe example where the kind needs one, and {} where the kind documents defaults. Nothing fires until an admin enables a rule in Settings.

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.users (id, email, display_name, status, deleted_at, delete_reason, purged_at, purge_reason, purged_identifiers, updated_at)
VALUES ('00000000-0000-4000-a000-000000000001', 'purged-00000000-0000-4000-a000-000000000001@purged.invalid', 'System', 'disabled', now(),
        'Internal System actor of automatic actions: not a person and no sign-in.', now(), 'Internal System actor: no sign-in, no identifiers.',
        '{"system": true}'::jsonb, now())
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.alert_rules (code, kind, params, audience, title_en, title_ar, body_en, body_ar, link, enabled, locked, created_by, updated_by)
VALUES
  ('seed-weekly-status-missing', 'weekly_status_missing', '{}'::jsonb, '{"type":"system_admin"}'::jsonb,
   'Weekly status missing: {{region}}', 'التحديث الأسبوعي غير مسلّم: {{region}}',
   'No weekly status update for {{region}} for the week of {{week}}.', 'لا يوجد تحديث أسبوعي للمنطقة {{region}} لأسبوع {{week}}.',
   '/status-updates', false, false, '00000000-0000-4000-a000-000000000001'::uuid, '00000000-0000-4000-a000-000000000001'::uuid),
  ('seed-record-idle-issues', 'record_idle', '{"register_key":"issues","state":"entry","days":7}'::jsonb, '{"type":"system_admin"}'::jsonb,
   'Issue idle for {{days}} days: {{record}}', 'مشكلة بلا حركة منذ {{days}} أيام: {{record}}',
   '{{record}} has been {{state}} for at least {{days}} days.', '{{record}} في حالة {{state}} منذ {{days}} أيام على الأقل.',
   NULL, false, false, '00000000-0000-4000-a000-000000000001'::uuid, '00000000-0000-4000-a000-000000000001'::uuid),
  ('seed-kpi-sla-breach', 'kpi_threshold', '{"kpi":"sla_breach","op":"above","value":10}'::jsonb, '{"type":"system_admin"}'::jsonb,
   'KPI over threshold: {{kpi}}', 'مؤشر فوق الحد: {{kpi}}',
   '{{kpi}} is {{value}} against a threshold of {{threshold}}.', '{{kpi}} بلغ {{value}} مقابل حد {{threshold}}.',
   NULL, false, false, '00000000-0000-4000-a000-000000000001'::uuid, '00000000-0000-4000-a000-000000000001'::uuid),
  ('seed-advance-unsettled', 'advance_unsettled', '{}'::jsonb, '{"type":"system_admin"}'::jsonb,
   'Advance not settled: {{record}}', 'سلفة غير مسوّاة: {{record}}',
   '{{record}} is {{state}} and has been open for {{days}} days.', '{{record}} في حالة {{state}} ومفتوحة منذ {{days}} أيام.',
   NULL, false, false, '00000000-0000-4000-a000-000000000001'::uuid, '00000000-0000-4000-a000-000000000001'::uuid),
  ('seed-invoice-due-soon', 'invoice_due_soon', '{"days":7}'::jsonb, '{"type":"system_admin"}'::jsonb,
   'Invoice due soon: {{record}}', 'فاتورة تستحق قريباً: {{record}}',
   'Invoice {{record}} is due on {{due}} ({{days}} days left).', 'الفاتورة {{record}} تستحق في {{due}} (متبقي {{days}} أيام).',
   NULL, false, false, '00000000-0000-4000-a000-000000000001'::uuid, '00000000-0000-4000-a000-000000000001'::uuid),
  ('seed-stock-below-reorder', 'stock_below_reorder', '{}'::jsonb, '{"type":"system_admin"}'::jsonb,
   'Stock below reorder level: {{item}}', 'المخزون دون حد إعادة الطلب: {{item}}',
   '{{item}} has {{available}} available against a reorder level of {{level}}.', '{{item}} المتاح منه {{available}} مقابل حد إعادة طلب {{level}}.',
   NULL, false, false, '00000000-0000-4000-a000-000000000001'::uuid, '00000000-0000-4000-a000-000000000001'::uuid),
  ('seed-link-orphans', 'link_orphans', '{"min_rows":1}'::jsonb, '{"type":"system_admin"}'::jsonb,
   'Broken register links: {{register}}', 'روابط سجلات مكسورة: {{register}}',
   '{{count}} row(s) of {{register}} point to a record that no longer exists ({{field}}).', '{{count}} صف في {{register}} يشير إلى سجل غير موجود ({{field}}).',
   '/admin/settings/alerts/rules', false, false, '00000000-0000-4000-a000-000000000001'::uuid, '00000000-0000-4000-a000-000000000001'::uuid),
  ('seed-sla-breach', 'sla_breach', '{}'::jsonb, '{"type":"system_admin"}'::jsonb,
   'SLA breach: {{party}}', 'تجاوز SLA: {{party}}',
   '{{party}} ({{type}}) has {{snags}} late snag(s), {{days}} day(s) late in all.', '{{party}} ({{type}}) لديه {{snags}} ملاحظة متأخرة بإجمالي {{days}} يوم تأخير.',
   NULL, false, false, '00000000-0000-4000-a000-000000000001'::uuid, '00000000-0000-4000-a000-000000000001'::uuid),
  ('seed-date-approaching', 'date_approaching', '{"register_key":"invoices","date_field":"due_date","days_before":14}'::jsonb, '{"type":"system_admin"}'::jsonb,
   'Date approaching: {{record}}', 'تاريخ يقترب: {{record}}',
   '{{record}} ({{register}}): {{field}} is {{due}} ({{days}} days left).', '{{record}} ({{register}}): {{field}} في {{due}} (متبقي {{days}} أيام).',
   NULL, false, false, '00000000-0000-4000-a000-000000000001'::uuid, '00000000-0000-4000-a000-000000000001'::uuid),
  ('seed-region-progress-drop', 'region_progress_drop', '{}'::jsonb, '{"type":"system_admin"}'::jsonb,
   'Progress drop: {{region}}', 'تراجع التقدم: {{region}}',
   '{{region}} fell {{drop}} points ({{from}} to {{to}}) over {{days}} days.', 'تراجع {{region}} بمقدار {{drop}} نقطة (من {{from}} إلى {{to}}) خلال {{days}} أيام.',
   NULL, false, false, '00000000-0000-4000-a000-000000000001'::uuid, '00000000-0000-4000-a000-000000000001'::uuid),
  ('seed-stuck-site', 'stuck_site', '{}'::jsonb, '{"type":"system_admin"}'::jsonb,
   'Stuck site: {{site}}', 'موقع متوقف: {{site}}',
   '{{site}} ({{region}}) has had no change for {{days}} days.', '{{site}} ({{region}}) بلا تغيير منذ {{days}} أيام.',
   NULL, false, false, '00000000-0000-4000-a000-000000000001'::uuid, '00000000-0000-4000-a000-000000000001'::uuid),
  ('seed-contractor-rejection-spike', 'contractor_rejection_spike', '{}'::jsonb, '{"type":"system_admin"}'::jsonb,
   'Rejection spike: {{contractor}}', 'قفزة في الرفض: {{contractor}}',
   '{{contractor}} had {{count}} returns in {{days}} days ({{previous}} before).', '{{contractor}} سجل {{count}} إعادة خلال {{days}} أيام ({{previous}} قبلها).',
   NULL, false, false, '00000000-0000-4000-a000-000000000001'::uuid, '00000000-0000-4000-a000-000000000001'::uuid),
  ('seed-link-empty', 'link_empty', '{"min_rows":1}'::jsonb, '{"type":"system_admin"}'::jsonb,
   'Records without a link: {{register}}', 'سجلات بلا رابط: {{register}}',
   '{{count}} row(s) of {{register}} have an empty {{field}} (target {{target}}).', '{{count}} صف في {{register}} حقل الرابط {{field}} فيها فارغ (الهدف {{target}}).',
   '/admin/settings/alerts/rules', false, false, '00000000-0000-4000-a000-000000000001'::uuid, '00000000-0000-4000-a000-000000000001'::uuid),
  ('seed-dlp-ending', 'dlp_ending', '{"days_before":30}'::jsonb, '{"type":"system_admin"}'::jsonb,
   'DLP ending: {{site}}', 'انتهاء DLP: {{site}}',
   '{{site}} ({{region}}): {{task}} DLP ends {{date}} ({{days}} days left).', '{{site}} ({{region}}): DLP للمهمة {{task}} ينتهي {{date}} (متبقي {{days}} أيام).',
   NULL, false, false, '00000000-0000-4000-a000-000000000001'::uuid, '00000000-0000-4000-a000-000000000001'::uuid),
  ('seed-result-failed', 'result_failed', '{"register_key":"quality","field_code":"result","fail_values":["Fail","Rejected"]}'::jsonb, '{"type":"system_admin"}'::jsonb,
   'Failed result: {{record}}', 'نتيجة فاشلة: {{record}}',
   '{{record}} ({{register}}) has result {{result}}.', '{{record}} ({{register}}) نتيجته {{result}}.',
   NULL, false, false, '00000000-0000-4000-a000-000000000001'::uuid, '00000000-0000-4000-a000-000000000001'::uuid),
  ('seed-link-conflict', 'link_conflict', '{"min_rows":1}'::jsonb, '{"type":"system_admin"}'::jsonb,
   'Closed records with open links: {{register}}', 'سجلات مغلقة مرتبطة بسجلات مفتوحة: {{register}}',
   '{{count}} approved row(s) of {{register}} point to a record that is still open ({{field}}).', '{{count}} صف معتمد في {{register}} يشير إلى سجل لا يزال مفتوحاً ({{field}}).',
   '/admin/settings/alerts/rules', false, false, '00000000-0000-4000-a000-000000000001'::uuid, '00000000-0000-4000-a000-000000000001'::uuid),
  ('seed-company-doc-expiry', 'company_doc_expiry', '{}'::jsonb, '{"type":"system_admin"}'::jsonb,
   'Company document expiring: {{company}}', 'مستند شركة يقترب انتهاؤه: {{company}}',
   '{{type}} of {{company}} expires on {{date}} ({{days}} days left).', 'ينتهي {{type}} للشركة {{company}} في {{date}} (متبقي {{days}} أيام).',
   NULL, false, false, '00000000-0000-4000-a000-000000000001'::uuid, '00000000-0000-4000-a000-000000000001'::uuid),
  ('seed-wiki-verification-due', 'wiki_verification_due', '{"days_before":14}'::jsonb, '{"type":"system_admin"}'::jsonb,
   'Wiki page to re-verify: {{page}}', 'صفحة ويكي تحتاج إعادة تحقق: {{page}}',
   'The wiki page {{page}} is due for re-verification on {{due}} ({{days}} days left).', 'صفحة الويكي {{page}} تستحق إعادة التحقق في {{due}} (متبقي {{days}} أيام).',
   '/wiki', false, false, '00000000-0000-4000-a000-000000000001'::uuid, '00000000-0000-4000-a000-000000000001'::uuid)
ON CONFLICT (code) DO NOTHING;

-- The seeds must pass the same params check the admin save applies; fail loudly here, not in the daily job.
DO $$
DECLARE r record; errs jsonb;
BEGIN
  FOR r IN SELECT * FROM public.alert_rules WHERE code LIKE 'seed-%' LOOP
    errs := public.alert_rule_params_errs(r.kind, r.params);
    IF errs <> '[]'::jsonb THEN RAISE EXCEPTION '8045: seed rule % (%) fails alert_rule_params_errs: %', r.code, r.kind, errs; END IF;
  END LOOP;
END $$;
