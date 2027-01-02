import { Injectable } from '@nestjs/common';
import { jsonObjectSchema } from '../common/json-value';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import { MODULES } from '../permissions/catalogue';
import { customModuleDefs } from '../permissions/custom-modules';
import { problems } from '../common/problem';
import { DbService } from '../db/db.service';
import { RuleSaveService } from '../platform/rule-save.service';
import { NotificationCenterService } from '../notifications/notification-center.service';

/**
 * Item 13 of the improvement research of 2026-11-27 (migration 0342, contract 0.15.242): the generic if/then alert rules, NOTIFICATIONS ONLY.
 * The database owns the rules (alert_rules_json, admin_alert_rule_save): the closed kinds with their params, the closed audience, the templates,
 * the If-Match version, the reason and the audit row. The daily job (jobs.service) fires them through alert_rules_run; a fire writes one in-app
 * notification per recipient, deduped by (rule, period, target). The screen is a System Admin screen (admin.settings edit for all regions), as
 * the other system settings; the service only shapes the call.
 */

const reason = z.string().trim().min(3).max(1000);

// The shape only; the closed per-kind params, the audience, the templates and the code are checked by the database (admin_alert_rule_save),
// which answers field errors per path.
const ruleSchema = z.object({
  code: z.string().min(2).max(61),
  kind: z.string().max(40),
  params: jsonObjectSchema.default({}),
  audience: jsonObjectSchema,
  title_en: z.string().max(200),
  title_ar: z.string().max(200),
  body_en: z.string().max(2000),
  body_ar: z.string().max(2000),
  link: z.string().max(200).nullish(),
  enabled: z.boolean().optional(),
  locked: z.boolean().optional(),
}).strict();

// Create and update send the whole rule (the database checks every field on both); the code is chosen at create and fixed once the rule exists.
const bodySchema = z.intersection(ruleSchema, z.object({ reason }));

interface RuleRow {
  id: string; code: string; kind: string; params: Record<string, unknown>; audience: Record<string, unknown>;
  title_en: string; title_ar: string; body_en: string; body_ar: string;
  link: string | null; enabled: boolean; locked: boolean; version: number; created_at: string; updated_at: string;
}

/**
 * 0.15.473 (migration 0614): the ready-made rules of the Automation centre. A template only fills the existing alert rule form: the admin reviews it,
 * gives a code and a reason and saves it through the same create call, so every check, the audit row and the notifications-only limit are those of the rules.
 * The closed list lives here (no table); `params` and `audience` are exactly what admin_alert_rule_save accepts.
 */
const TEMPLATES = [
  { id: 'data-completeness', kind: 'data_gaps', params: { min_sites: 1 }, audience: { type: 'module', module: 'sites' }, link: '/sites?data_gaps=with',
    title_en: 'Data to complete: {{region}}', title_ar: 'بيانات تحتاج استكمالاً: {{region}}',
    body_en: '{{count}} site(s) in {{region}} have missing data for the week of {{week}}. Open the sites with data gaps and complete them.', body_ar: '{{count}} موقعاً في {{region}} ينقصها بيانات لأسبوع {{week}}. افتح المواقع ذات النواقص واستكملها.' },
  { id: 'links-conflict', kind: 'link_conflict', params: { min_rows: 1 }, audience: { type: 'system_admin' }, link: '/admin/settings/alerts/rules',
    title_en: 'Closed records with open links: {{register}}', title_ar: 'سجلات مغلقة مرتبطة بسجلات مفتوحة: {{register}}',
    body_en: '{{count}} approved row(s) of {{register}} point to a record that is still open ({{field}}).', body_ar: '{{count}} صف معتمد في {{register}} يشير إلى سجل لا يزال مفتوحاً ({{field}}).' },
  { id: 'weekly-status', kind: 'weekly_status_missing', params: {}, audience: { type: 'system_admin' }, link: '/status-updates',
    title_en: 'Weekly status missing: {{region}}', title_ar: 'التحديث الأسبوعي غير مسلّم: {{region}}',
    body_en: 'No weekly status update for {{region}} for the week of {{week}}.', body_ar: 'لا يوجد تحديث أسبوعي للمنطقة {{region}} لأسبوع {{week}}.' },
  { id: 'issue-stuck', kind: 'record_idle', params: { register_key: 'issues', state: 'entry', days: 7 }, audience: { type: 'system_admin' }, link: null,
    title_en: 'Issue idle for {{days}} days: {{record}}', title_ar: 'مشكلة بلا حركة منذ {{days}} أيام: {{record}}',
    body_en: '{{record}} has been {{state}} for at least {{days}} days.', body_ar: '{{record}} في حالة {{state}} منذ {{days}} أيام على الأقل.' },
  { id: 'advance-unsettled', kind: 'advance_unsettled', params: {}, audience: { type: 'system_admin' }, link: null,
    title_en: 'Advance not settled: {{record}}', title_ar: 'سلفة غير مسوّاة: {{record}}',
    body_en: '{{record}} is {{state}} and has been open for {{days}} days.', body_ar: '{{record}} في حالة {{state}} ومفتوحة منذ {{days}} أيام.' },
  { id: 'invoice-due', kind: 'invoice_due_soon', params: { days: 7 }, audience: { type: 'system_admin' }, link: null,
    title_en: 'Invoice due soon: {{record}}', title_ar: 'فاتورة تستحق قريباً: {{record}}',
    body_en: 'Invoice {{record}} is due on {{due}} ({{days}} days left).', body_ar: 'الفاتورة {{record}} تستحق في {{due}} (متبقي {{days}} أيام).' },
  { id: 'late-task', kind: 'task_overdue', params: { days_late: 1, repeat_days: 7, holders: true }, audience: { type: 'system_admin' }, link: null,
    title_en: 'Late task: {{task}}', title_ar: 'مهمة متأخرة: {{task}}',
    body_en: '{{task}} is {{days}} day(s) past its planned date ({{region}}).', body_ar: '{{task}} متأخرة {{days}} يوما عن تاريخها المخطط ({{region}}).' },
  { id: 'links-orphans', kind: 'link_orphans', params: { min_rows: 1 }, audience: { type: 'system_admin' }, link: '/admin/settings/alerts/rules',
    title_en: 'Broken register links: {{register}}', title_ar: 'روابط سجلات مكسورة: {{register}}',
    body_en: '{{count}} row(s) of {{register}} point to a record that no longer exists ({{field}}).', body_ar: '{{count}} صف في {{register}} يشير إلى سجل غير موجود ({{field}}).' },
  { id: 'wiki-verification-due', kind: 'wiki_verification_due', params: { days_before: 14 }, audience: { type: 'system_admin' }, link: '/wiki',
    title_en: 'Wiki page due for re-verification: {{page}}', title_ar: 'صفحة ويكي تحتاج إعادة تحقق: {{page}}',
    body_en: '{{page}} is due for re-verification on {{due}} ({{days}} days left).', body_ar: '{{page}} تحتاج إعادة تحقق في {{due}} (متبقي {{days}} يوم).' },
  { id: 'report-threshold', kind: 'report_threshold', params: { source: 'sites', metric: 'count', op: 'gt', value: 1000, pending_minutes: 0, cooldown_hours: 24, project_id: null, exception_report_key: 'exception', notification_type: 'alert_rule' }, audience: { type: 'system_admin' }, link: '/reports/library?report=exception',
    title_en: 'Report threshold crossed: {{source}} reached {{value}}', title_ar: 'تم تجاوز حد التقرير: {{source}} وصل إلى {{value}}',
    body_en: 'The register {{source}} has {{value}} rows, crossing the alert threshold.', body_ar: 'وصل عدد صفوف السجل {{source}} إلى {{value}} متجاوزاً حد التنبيه.' },
  { id: 'pmo-evm', kind: 'pmo_evm_variance', params: { metric: 'spi', op: 'lt', value: 0.9, pending_minutes: 0, cooldown_hours: 24, project_id: null, exception_report_key: 'exception', notification_type: 'alert_rule' }, audience: { type: 'system_admin' }, link: '/reports/library?report=exception',
    title_en: 'Schedule performance below threshold: {{metric}} is {{value}}', title_ar: 'أداء الجدول الزمني دون الحد: {{metric}} هو {{value}}',
    body_en: 'The metric {{metric}} is {{value}} for {{scope}}, below the alert threshold.', body_ar: 'قيمة المقياس {{metric}} هي {{value}} لنطاق {{scope}}، دون حد التنبيه.' },
  { id: 'pmo-budget', kind: 'pmo_budget_overrun', params: { metric: 'budget_used_pct', op: 'gt', value: 100, pending_minutes: 0, cooldown_hours: 24, project_id: null, exception_report_key: 'exception', notification_type: 'alert_rule' }, audience: { type: 'system_admin' }, link: '/reports/library?report=exception',
    title_en: 'Budget overrun: {{metric}} is {{value}}%', title_ar: 'تجاوز الميزانية: {{metric}} هو {{value}}٪',
    body_en: 'The metric {{metric}} reached {{value}} for {{scope}}, over the budget threshold.', body_ar: 'وصل المقياس {{metric}} إلى {{value}} لنطاق {{scope}}، متجاوزاً حد الميزانية.' },
  { id: 'pmo-capacity', kind: 'pmo_capacity_crisis', params: { metric: 'allocation_load_pct', op: 'gt', value: 100, pending_minutes: 0, cooldown_hours: 24, project_id: null, exception_report_key: 'exception', notification_type: 'alert_rule' }, audience: { type: 'system_admin' }, link: '/reports/library?report=exception',
    title_en: 'Capacity crisis: {{metric}} is {{value}}%', title_ar: 'أزمة سعة: {{metric}} هو {{value}}٪',
    body_en: 'The metric {{metric}} reached {{value}} for {{scope}}, over the capacity threshold.', body_ar: 'وصل المقياس {{metric}} إلى {{value}} لنطاق {{scope}}، متجاوزاً حد السعة.' },
  { id: 'pmo-risk', kind: 'pmo_risk_threshold', params: { metric: 'risk_open_high', op: 'gte', value: 1, pending_minutes: 0, cooldown_hours: 24, project_id: null, exception_report_key: 'exception', notification_type: 'alert_rule' }, audience: { type: 'system_admin' }, link: '/reports/library?report=exception',
    title_en: 'Risk threshold reached: {{metric}} is {{value}}', title_ar: 'تم بلوغ حد المخاطر: {{metric}} هو {{value}}',
    body_en: 'The metric {{metric}} is {{value}} for {{scope}}, at or over the risk threshold.', body_ar: 'قيمة المقياس {{metric}} هي {{value}} لنطاق {{scope}}، عند حد المخاطر أو فوقه.' },
  { id: 'pmo-gate-due', kind: 'pmo_gate_due', params: { value: 1, window_days: 7, op: 'gte', pending_minutes: 0, cooldown_hours: 24, project_id: null, exception_report_key: 'exception', notification_type: 'alert_rule' }, audience: { type: 'system_admin' }, link: '/reports/library?report=exception',
    title_en: '{{value}} gate(s) due within {{days}} days', title_ar: '{{value}} بوابة مستحقة خلال {{days}} أيام',
    body_en: '{{value}} gate(s) are due within {{days}} days.', body_ar: '{{value}} بوابة مستحقة خلال {{days}} أيام.' },
  { id: 'pmo-benefits-due', kind: 'pmo_benefits_review_due', params: { value: 1, window_days: 7, op: 'gte', pending_minutes: 0, cooldown_hours: 24, project_id: null, exception_report_key: 'exception', notification_type: 'alert_rule' }, audience: { type: 'system_admin' }, link: '/reports/library?report=exception',
    title_en: '{{value}} benefit review(s) due within {{days}} days', title_ar: '{{value}} مراجعة منافع مستحقة خلال {{days}} أيام',
    body_en: '{{value}} benefit review(s) are due within {{days}} days.', body_ar: '{{value}} مراجعة منافع مستحقة خلال {{days}} أيام.' },
] as const;

@Injectable()
export class AlertRulesService extends RuleSaveService<typeof bodySchema> {
  constructor(db: DbService, access: AccessService, private readonly center: NotificationCenterService) {
    super(db, access, {
      schema: bodySchema,
      adminDetail: 'Only a System Admin manages the alert rules.',
      saveSql: (rule, r, id, version) => Prisma.sql`
        SELECT admin_alert_rule_save(${JSON.stringify(rule)}::jsonb, ${r}::text, ${id}::uuid, ${version}::int) AS j`,
    });
  }

  /** GET /settings/alert-rules: the rules plus the closed catalogues the form offers (kinds, audiences, registers, modules). Registers: enabled definitions only, never the 7 matrix-only rows. */
  async get() {
    await this.requireAdmin();
    const rules = (await this.db.tx.$queryRaw<{ j: RuleRow[] }[]>(Prisma.sql`SELECT alert_rules_json() AS j`))[0]!.j;
    const registers = await this.db.tx.$queryRaw<{ register_key: string; name_en: string; name_ar: string | null; module_key: string }[]>(Prisma.sql`
      SELECT register_key, name_en, name_ar, module_key FROM register_definitions WHERE is_active AND enabled ORDER BY sort_order`);
    const date_fields = await this.db.tx.$queryRaw<{ register_key: string; code: string; label_en: string; label_ar: string | null }[]>(Prisma.sql`
      SELECT f.register_key, f.code, f.label_en, f.label_ar FROM register_fields f JOIN register_definitions d ON d.register_key = f.register_key
       WHERE d.is_active AND d.enabled AND f.field_type = 'date' ORDER BY d.sort_order, f.sort_order`);
    const kpis = (await this.db.tx.$queryRaw<{ k: { code: string; label_en: string; label_ar: string; unit: string; direction: string }[] }[]>(Prisma.sql`
      SELECT dashboard_settings_catalogue() -> 'kpis' AS k`))[0]!.k;
    // ISO-DEEP-E-PROB-03: per-kind source state, so a PMO rule waiting for its dictionary is visible.
    const source_states = await this.db.tx.$queryRaw<{ kind: string; state: string }[]>(Prisma.sql`
      SELECT k AS kind, report_alert_source_state(k) AS state FROM unnest(ARRAY[
        'report_threshold','pmo_evm_variance','pmo_risk_threshold','pmo_gate_due',
        'pmo_benefits_review_due','pmo_budget_overrun','pmo_capacity_crisis']) AS k`);
    return {
      rules,
      source_states,
      catalogue: {
        kinds: [
          { kind: 'weekly_status_missing', params: [] },
          { kind: 'record_idle', params: ['register_key', 'state', 'days'] },
          { kind: 'kpi_threshold', params: ['kpi', 'op', 'value'] },
          { kind: 'advance_unsettled', params: ['days'] },
          { kind: 'invoice_due_soon', params: ['days'] },
          { kind: 'link_orphans', params: ['register_key', 'field_code', 'min_rows'] },
          { kind: 'sla_breach', params: ['party_type', 'min_late_days', 'min_snags'] },
          { kind: 'link_empty', params: ['register_key', 'field_code', 'min_rows'] },
          { kind: 'dlp_ending', params: ['days_before'] },
          { kind: 'result_failed', params: ['register_key', 'field_code', 'fail_values', 'snag_field', 'auto_snag'] },
          { kind: 'date_approaching', params: ['register_key', 'date_field', 'days_before', 'overdue_days'] },
          { kind: 'wiki_verification_due', params: ['days_before'] },
          { kind: 'stock_below_reorder', params: ['draft_pr'] },
          { kind: 'region_progress_drop', params: ['points', 'days'] },
          { kind: 'stuck_site', params: ['days'] },
          { kind: 'task_overdue', params: ['days_late', 'repeat_days', 'holders'] },
          { kind: 'contractor_rejection_spike', params: ['days', 'min_rejections', 'factor'] },
          { kind: 'link_conflict', params: ['register_key', 'field_code', 'min_rows'] },
          { kind: 'data_gaps', params: ['min_sites'] },
          { kind: 'company_doc_expiry', params: ['type_code', 'days', 'repeat_weekly'] },
          // R1-3 (0900) + DIRECT-ACT-49 (9995): deviation kinds carry pending/cooldown plus explicit project scope, exception-report key and central-matrix type; channels are chosen only by the matrix.
          { kind: 'report_threshold', params: ['source', 'metric', 'op', 'value', 'pending_minutes', 'cooldown_hours', 'project_id', 'exception_report_key', 'notification_type'] },
          { kind: 'pmo_evm_variance', params: ['metric', 'scope', 'op', 'value', 'pending_minutes', 'cooldown_hours', 'project_id', 'exception_report_key', 'notification_type'] },
          { kind: 'pmo_risk_threshold', params: ['metric', 'scope', 'op', 'value', 'pending_minutes', 'cooldown_hours', 'project_id', 'exception_report_key', 'notification_type'] },
          { kind: 'pmo_gate_due', params: ['value', 'window_days', 'op', 'pending_minutes', 'cooldown_hours', 'project_id', 'exception_report_key', 'notification_type'] },
          { kind: 'pmo_benefits_review_due', params: ['value', 'window_days', 'op', 'pending_minutes', 'cooldown_hours', 'project_id', 'exception_report_key', 'notification_type'] },
          { kind: 'pmo_budget_overrun', params: ['metric', 'scope', 'op', 'value', 'pending_minutes', 'cooldown_hours', 'project_id', 'exception_report_key', 'notification_type'] },
          { kind: 'pmo_capacity_crisis', params: ['metric', 'scope', 'op', 'value', 'pending_minutes', 'cooldown_hours', 'project_id', 'exception_report_key', 'notification_type'] },
        ],
        kpis,
        audiences: ['system_admin', 'module'],
        templates: TEMPLATES,
        registers,
        date_fields,
        modules: [...MODULES, ...(await customModuleDefs(this.db, true))].map((m) => ({ key: m.key, name_en: m.name_en })),
      },
    };
  }

  /** GET /settings/alert-rules/runs (0.15.473, migration 0614): the last runs of the rules, written by the system (audit action alert_rule_run, no actor). System Admin. */
  async runs() {
    await this.requireAdmin();
    return { runs: (await this.db.tx.$queryRaw<{ j: unknown[] }[]>(Prisma.sql`SELECT alert_rule_runs_json(50) AS j`))[0]!.j };
  }

  /** GET /settings/alert-rules/{id}/dry-run (0.15.1478, migration 1478): what the rule would send now, evaluated in a sub-transaction that is rolled back. System Admin. */
  async dryRun(id: string) {
    await this.requireAdmin();
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw problems.validation([{ path: '/id', code: 'invalid', message: 'The rule id.' }]);
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT alert_rule_dry_run_json(${id}::uuid) AS j`))[0]!.j;
  }

  /** GET /settings/alert-rules/{id}/log (0.15.1478, migration 1478): the last runs and firings of one rule. System Admin. */
  async log(id: string) {
    await this.requireAdmin();
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw problems.validation([{ path: '/id', code: 'invalid', message: 'The rule id.' }]);
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT alert_rule_log_json(${id}::uuid, 50) AS j`))[0]!.j;
  }

  /** GET /settings/alert-rules/link-orphans (0.15.510, migration 0650): the dangling-link report with example ids, System Admin. */
  async linkOrphans() {
    await this.requireAdmin();
    return { links: (await this.db.tx.$queryRaw<{ j: unknown[] }[]>(Prisma.sql`SELECT register_link_orphans_json(20) AS j`))[0]!.j };
  }

  /** POST /settings/alert-rules: create a rule. PUT /settings/alert-rules/{id} (If-Match): update a rule. Both in RuleSaveService. */

  private uuid(id: string): string {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw problems.validation([{ path: '/id', code: 'invalid', message: 'The rule id.' }]);
    return id;
  }

  /** PUT /settings/alert-rules/{id}/deviation-scope (DIRECT-ACT-49, 9995): explicit project scope + exception-report link + central-matrix type. */
  async saveDeviationScope(id: string, raw: unknown) {
    await this.requireAdmin();
    const b = z.object({
      project_id: z.string().uuid().nullable(),
      exception_report_key: z.string().regex(/^[a-z][a-z0-9_-]{1,60}$/).default('exception'),
      notification_type: z.string().regex(/^[a-z][a-z0-9_.-]{1,80}$/).default('alert_rule'),
      reason,
    }).strict().parse(raw);
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT deviation_alert_settings_save(${this.uuid(id)}::uuid, ${b.project_id}::uuid, ${b.exception_report_key}::text, ${b.notification_type}::text, ${b.reason}::text) AS j`);
    return r[0]!.j;
  }

  /** GET /settings/alert-rules/{id}/deviation-scope (9995): scope/link/matrix type/last test, never a channel secret. */
  async deviationScope(id: string) {
    await this.requireAdmin();
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT deviation_alert_scope_json(${this.uuid(id)}::uuid) AS j`);
    return r[0]!.j;
  }

  /** POST /settings/alert-rules/{id}/test-alert (9995): one test notice to the requesting admin through the central matrix only; outcome recorded. */
  async testAlert(id: string, raw: unknown) {
    await this.requireAdmin();
    const b = z.object({ reason }).strict().parse(raw);
    const scope = (await this.deviationScope(id)) as { code: string; notification_type: string; link: string | null; project_id: string | null };
    const routed = await this.center.route(scope.notification_type);
    let status: 'ok' | 'blocked' | 'failed' = 'ok';
    let detail = `channels=${routed.channels.join(',') || 'none'}`;
    if (!routed.channels.length) { status = 'blocked'; detail = routed.blocked.map((x) => `${x.channel}:${x.reason}`).join('; ').slice(0, 500) || 'no channel routed by the central matrix'; }
    else {
      try {
        const me = (await this.db.tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT public.app_actor() AS id`))[0]!.id;
        const n = await this.center.emit({ event: scope.notification_type, entity: 'alert_rule', entity_id: this.uuid(id), recipients: [me],
          title: `Deviation alert test: ${scope.code}`, body: 'Test alert from Settings. The exception report link carries the explicit project scope.', link: scope.link });
        if (!n) { status = 'blocked'; detail = 'the central matrix wrote no notice'; }
      } catch (e) { status = 'failed'; detail = (e instanceof Error ? e.message : 'test failed').slice(0, 500); }
    }
    const r = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(Prisma.sql`
      SELECT deviation_alert_test_record(${this.uuid(id)}::uuid, ${status}::text, ${detail}::text, ${b.reason}::text) AS j`);
    return { ...r[0]!.j, test_status: status, test_detail: detail, channels: routed.channels };
  }

  /** DELETE /settings/alert-rules/{id} (9995): audited delete; a deleted rule never fires. */
  async deleteRule(id: string, raw: unknown) {
    await this.requireAdmin();
    const b = z.object({ reason }).strict().parse(raw);
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT deviation_alert_delete(${this.uuid(id)}::uuid, ${b.reason}::text) AS j`);
    return r[0]!.j;
  }
}
