import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import { MODULES } from '../permissions/catalogue';
import { customModuleDefs } from '../permissions/custom-modules';
import { parseIfMatch } from '../common/etag';
import { ProblemException, problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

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
  params: z.record(z.string(), z.unknown()).default({}),
  audience: z.record(z.string(), z.unknown()),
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
  { id: 'links-orphans', kind: 'link_orphans', params: { min_rows: 1 }, audience: { type: 'system_admin' }, link: '/admin/settings/alerts/rules',
    title_en: 'Broken register links: {{register}}', title_ar: 'روابط سجلات مكسورة: {{register}}',
    body_en: '{{count}} row(s) of {{register}} point to a record that no longer exists ({{field}}).', body_ar: '{{count}} صف في {{register}} يشير إلى سجل غير موجود ({{field}}).' },
  { id: 'wiki-verification-due', kind: 'wiki_verification_due', params: { days_before: 14 }, audience: { type: 'system_admin' }, link: '/wiki',
    title_en: 'Wiki page due for re-verification: {{page}}', title_ar: 'صفحة ويكي تحتاج إعادة تحقق: {{page}}',
    body_en: '{{page}} is due for re-verification on {{due}} ({{days}} days left).', body_ar: '{{page}} تحتاج إعادة تحقق في {{due}} (متبقي {{days}} يوم).' },
  { id: 'report-threshold', kind: 'report_threshold', params: { source: 'sites', metric: 'count', op: 'gt', value: 1000, pending_minutes: 0, cooldown_hours: 24, channels: 'in_app' }, audience: { type: 'system_admin' }, link: '/reports/library',
    title_en: 'Report threshold crossed: {{source}} reached {{value}}', title_ar: 'تم تجاوز حد التقرير: {{source}} وصل إلى {{value}}',
    body_en: 'The register {{source}} has {{value}} rows, crossing the alert threshold.', body_ar: 'وصل عدد صفوف السجل {{source}} إلى {{value}} متجاوزاً حد التنبيه.' },
  { id: 'pmo-evm', kind: 'pmo_evm_variance', params: { metric: 'spi', op: 'lt', value: 0.9, pending_minutes: 0, cooldown_hours: 24, channels: 'in_app' }, audience: { type: 'system_admin' }, link: '/reports/library',
    title_en: 'Schedule performance below threshold: {{metric}} is {{value}}', title_ar: 'أداء الجدول الزمني دون الحد: {{metric}} هو {{value}}',
    body_en: 'The metric {{metric}} is {{value}} for {{scope}}, below the alert threshold.', body_ar: 'قيمة المقياس {{metric}} هي {{value}} لنطاق {{scope}}، دون حد التنبيه.' },
  { id: 'pmo-budget', kind: 'pmo_budget_overrun', params: { metric: 'budget_used_pct', op: 'gt', value: 100, pending_minutes: 0, cooldown_hours: 24, channels: 'in_app' }, audience: { type: 'system_admin' }, link: '/reports/library',
    title_en: 'Budget overrun: {{metric}} is {{value}}%', title_ar: 'تجاوز الميزانية: {{metric}} هو {{value}}٪',
    body_en: 'The metric {{metric}} reached {{value}} for {{scope}}, over the budget threshold.', body_ar: 'وصل المقياس {{metric}} إلى {{value}} لنطاق {{scope}}، متجاوزاً حد الميزانية.' },
  { id: 'pmo-capacity', kind: 'pmo_capacity_crisis', params: { metric: 'allocation_load_pct', op: 'gt', value: 100, pending_minutes: 0, cooldown_hours: 24, channels: 'in_app' }, audience: { type: 'system_admin' }, link: '/reports/library',
    title_en: 'Capacity crisis: {{metric}} is {{value}}%', title_ar: 'أزمة سعة: {{metric}} هو {{value}}٪',
    body_en: 'The metric {{metric}} reached {{value}} for {{scope}}, over the capacity threshold.', body_ar: 'وصل المقياس {{metric}} إلى {{value}} لنطاق {{scope}}، متجاوزاً حد السعة.' },
  { id: 'pmo-risk', kind: 'pmo_risk_threshold', params: { metric: 'risk_open_high', op: 'gte', value: 1, pending_minutes: 0, cooldown_hours: 24, channels: 'in_app' }, audience: { type: 'system_admin' }, link: '/reports/library',
    title_en: 'Risk threshold reached: {{metric}} is {{value}}', title_ar: 'تم بلوغ حد المخاطر: {{metric}} هو {{value}}',
    body_en: 'The metric {{metric}} is {{value}} for {{scope}}, at or over the risk threshold.', body_ar: 'قيمة المقياس {{metric}} هي {{value}} لنطاق {{scope}}، عند حد المخاطر أو فوقه.' },
  { id: 'pmo-gate-due', kind: 'pmo_gate_due', params: { value: 1, window_days: 7, op: 'gte', pending_minutes: 0, cooldown_hours: 24, channels: 'in_app' }, audience: { type: 'system_admin' }, link: '/reports/library',
    title_en: '{{value}} gate(s) due within {{days}} days', title_ar: '{{value}} بوابة مستحقة خلال {{days}} أيام',
    body_en: '{{value}} gate(s) are due within {{days}} days.', body_ar: '{{value}} بوابة مستحقة خلال {{days}} أيام.' },
  { id: 'pmo-benefits-due', kind: 'pmo_benefits_review_due', params: { value: 1, window_days: 7, op: 'gte', pending_minutes: 0, cooldown_hours: 24, channels: 'in_app' }, audience: { type: 'system_admin' }, link: '/reports/library',
    title_en: '{{value}} benefit review(s) due within {{days}} days', title_ar: '{{value}} مراجعة منافع مستحقة خلال {{days}} أيام',
    body_en: '{{value}} benefit review(s) are due within {{days}} days.', body_ar: '{{value}} مراجعة منافع مستحقة خلال {{days}} أيام.' },
] as const;

@Injectable()
export class AlertRulesService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private async requireAdmin(): Promise<void> {
    if (!(await this.access.isSystemAdmin())) throw new ProblemException(403, 'action_forbidden', { detail: 'Only a System Admin manages the alert rules.' });
  }

  /** GET /settings/alert-rules: the rules plus the closed catalogues the form offers (kinds, audiences, registers, modules). */
  async get() {
    await this.requireAdmin();
    const rules = (await this.db.tx.$queryRaw<{ j: RuleRow[] }[]>(Prisma.sql`SELECT alert_rules_json() AS j`))[0]!.j;
    const registers = await this.db.tx.$queryRaw<{ register_key: string; name_en: string; name_ar: string | null; module_key: string }[]>(Prisma.sql`
      SELECT register_key, name_en, name_ar, module_key FROM register_definitions WHERE is_active ORDER BY sort_order`);
    const date_fields = await this.db.tx.$queryRaw<{ register_key: string; code: string; label_en: string; label_ar: string | null }[]>(Prisma.sql`
      SELECT f.register_key, f.code, f.label_en, f.label_ar FROM register_fields f JOIN register_definitions d ON d.register_key = f.register_key
       WHERE d.is_active AND f.field_type = 'date' ORDER BY d.sort_order, f.sort_order`);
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
          { kind: 'contractor_rejection_spike', params: ['days', 'min_rejections', 'factor'] },
          { kind: 'link_conflict', params: ['register_key', 'field_code', 'min_rows'] },
          { kind: 'company_doc_expiry', params: ['type_code', 'days', 'repeat_weekly'] },
          // R1-3 (0900): the report and PMO kinds — pending_minutes, cooldown_hours and channels ride on every one.
          { kind: 'report_threshold', params: ['source', 'metric', 'op', 'value', 'pending_minutes', 'cooldown_hours', 'channels'] },
          { kind: 'pmo_evm_variance', params: ['metric', 'scope', 'op', 'value', 'pending_minutes', 'cooldown_hours', 'channels'] },
          { kind: 'pmo_risk_threshold', params: ['metric', 'scope', 'op', 'value', 'pending_minutes', 'cooldown_hours', 'channels'] },
          { kind: 'pmo_gate_due', params: ['value', 'window_days', 'op', 'pending_minutes', 'cooldown_hours', 'channels'] },
          { kind: 'pmo_benefits_review_due', params: ['value', 'window_days', 'op', 'pending_minutes', 'cooldown_hours', 'channels'] },
          { kind: 'pmo_budget_overrun', params: ['metric', 'scope', 'op', 'value', 'pending_minutes', 'cooldown_hours', 'channels'] },
          { kind: 'pmo_capacity_crisis', params: ['metric', 'scope', 'op', 'value', 'pending_minutes', 'cooldown_hours', 'channels'] },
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

  /** POST /settings/alert-rules: create a rule. */
  async create(raw: unknown): Promise<{ id: string; version: number }> {
    await this.requireAdmin();
    const b = parse(bodySchema, raw);
    const { reason: r, ...rule } = b;
    const out = await this.db.tx.$queryRaw<{ j: { id: string; version: number } }[]>(Prisma.sql`
      SELECT admin_alert_rule_save(${JSON.stringify(rule)}::jsonb, ${r}::text, NULL::uuid, NULL::int) AS j`);
    return out[0]!.j;
  }

  /** PUT /settings/alert-rules/{id} (If-Match): update a rule. */
  async update(id: string, ifMatch: string | undefined, raw: unknown): Promise<{ id: string; version: number }> {
    await this.requireAdmin();
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw problems.validation([{ path: '/id', code: 'invalid', message: 'The rule id.' }]);
    const version = parseIfMatch(ifMatch);
    const b = parse(bodySchema, raw);
    const { reason: r, ...rule } = b;
    const out = await this.db.tx.$queryRaw<{ j: { id: string; version: number } }[]>(Prisma.sql`
      SELECT admin_alert_rule_save(${JSON.stringify(rule)}::jsonb, ${r}::text, ${id}::uuid, ${version}::int) AS j`);
    return out[0]!.j;
  }
}
