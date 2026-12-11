import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { parseIfMatch } from '../common/etag';
import { ProblemException, problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import {
  DEFAULT_CONDITION_SETTINGS,
  evaluateTree,
  migrateLegacyCondition,
  treeProblem,
  type ConditionGroup,
  type ConditionSettings,
} from './report-alert-conditions.evaluate';

/**
 * C1-13 (migration 10320): advanced alert conditions for report schedules.
 * The database owns the condition sets (report_alert_condition_save/get/
 * delete), the hit log and the settings key; this service only shapes the
 * calls and evaluates. The hourly worker of R1-3 evaluates by calling
 * `evaluate` + `recordRun` with the value it measured; the first run records
 * the value with NO hit, exactly as the spec requires.
 */

const reason = z.string().trim().min(3).max(1000);
const leafSchema = z.object({
  kind: z.literal('condition'),
  metric: z.literal('value'),
  op: z.enum(['gt', 'gte', 'lt', 'lte', 'eq', 'relative_increase', 'relative_decrease', 'relative_either']),
  value: z.number().finite(),
}).strict();
type NodeInput = z.infer<typeof leafSchema> | { kind: 'group'; op: 'and' | 'or'; children: NodeInput[] };
const groupSchema: z.ZodType<{ kind: 'group'; op: 'and' | 'or'; children: NodeInput[] }> = z.lazy(() =>
  z.object({ kind: z.literal('group'), op: z.enum(['and', 'or']), children: z.array(z.union([leafSchema, groupSchema])).min(1).max(10) }).strict());
const saveBody = z.object({
  report_key: z.string().trim().min(1).max(120),
  saved_view_id: z.string().uuid().nullish(),
  conditions: groupSchema,
  reason,
}).strict();
const settingsBody = z.object({
  relative_threshold_pct: z.number().min(0).max(10000),
  direction: z.enum(['increase', 'decrease', 'either']),
  min_absolute: z.number().min(0),
  max_conditions: z.number().int().min(1).max(10),
  max_depth: z.number().int().min(1).max(3),
  test_before_save: z.boolean(),
  reason,
}).strict();
const testBody = z.object({
  conditions: groupSchema,
  value: z.number().finite(),
  previous_value: z.number().finite().nullish(),
}).strict();
const runBody = z.object({
  value: z.number().finite(),
  channel: z.enum(['in_app', 'email', 'both']).optional(),
}).strict();
const legacyBody = z.object({
  report_key: z.string().trim().min(1).max(120),
  legacy: z.object({ op: z.enum(['gt', 'gte', 'lt', 'lte', 'eq']), value: z.number().finite() }).strict(),
  reason,
}).strict();

@Injectable()
export class ReportAlertConditionsService {
  constructor(private readonly db: DbService) {}

  private async settings(): Promise<ConditionSettings> {
    const rows = await this.db.tx.$queryRaw<{ j: ConditionSettings }[]>(Prisma.sql`SELECT report_alert_conditions_cfg() AS j`);
    return { ...DEFAULT_CONDITION_SETTINGS, ...(rows[0]?.j ?? {}) };
  }

  /** GET /reports/alert-conditions/settings: the defaults and limits of the editor, with the version for If-Match. */
  async getSettings() {
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT report_alert_conditions_state() AS j`))[0]!.j;
  }

  /** PUT /reports/alert-conditions/settings (If-Match): System Admin only — the database checks the right, the reason and the version. */
  async setSettings(ifMatch: string | undefined, raw: unknown) {
    const b = parse(settingsBody, raw);
    const { reason: r, ...cfg } = b;
    const version = parseIfMatch(ifMatch);
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT admin_set_report_alert_conditions(${JSON.stringify(cfg)}::jsonb, ${r}::text, ${version}::int) AS j`))[0]!.j;
  }

  /** GET /reports/alert-conditions/:scheduleId: the condition set of one schedule, with its hit log. Owner or System Admin. */
  async get(scheduleId: string) {
    if (!scheduleId || scheduleId.length > 80) throw problems.notFound();
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT report_alert_condition_get(${scheduleId}::text) AS j`))[0]!.j;
  }

  /** PUT /reports/alert-conditions/:scheduleId: save (create or replace) the condition set. Owner only. */
  async save(scheduleId: string, raw: unknown) {
    if (!scheduleId || scheduleId.length > 80) throw problems.notFound();
    const b = parse(saveBody, raw);
    const settings = await this.settings();
    const problem = treeProblem(b.conditions, settings);
    if (problem) throw problems.validation([{ path: '/conditions', code: 'invalid', message: problem }]);
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT report_alert_condition_save(${scheduleId}::text, ${b.report_key}::text,
        ${b.saved_view_id ?? null}::uuid, ${JSON.stringify(b.conditions)}::jsonb, ${b.reason}::text) AS j`))[0]!.j;
  }

  /** DELETE /reports/alert-conditions/:scheduleId: clear the condition set. Owner only; the hit log stays for audit. */
  async remove(scheduleId: string, raw: unknown) {
    if (!scheduleId || scheduleId.length > 80) throw problems.notFound();
    const b = parse(z.object({ reason }).strict(), raw);
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT report_alert_condition_delete(${scheduleId}::text, ${b.reason}::text) AS j`))[0]!.j;
  }

  /** POST /reports/alert-conditions/:scheduleId/migrate-legacy: wrap the R1-3 single condition into a one-condition group. No-op when a set exists. */
  async migrateLegacy(scheduleId: string, raw: unknown) {
    if (!scheduleId || scheduleId.length > 80) throw problems.notFound();
    const b = parse(legacyBody, raw);
    void migrateLegacyCondition(b.legacy);
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT report_alert_condition_migrate_legacy(${scheduleId}::text, ${b.report_key}::text, ${JSON.stringify(b.legacy)}::jsonb) AS j`))[0]!.j;
  }

  /**
   * POST /reports/alert-conditions/test: evaluate a tree against a value
   * without saving anything — the "test now" button of the editor, run
   * against the last stored value. Relative leaves never fire without a
   * previous value (the first-run rule).
   */
  async test(raw: unknown) {
    const b = parse(testBody, raw);
    const settings = await this.settings();
    const problem = treeProblem(b.conditions, settings);
    if (problem) throw problems.validation([{ path: '/conditions', code: 'invalid', message: problem }]);
    const { hit, leaves } = evaluateTree(b.conditions as ConditionGroup, b.value, b.previous_value ?? null, settings);
    return {
      hit,
      value: b.value,
      previous_value: b.previous_value ?? null,
      pct_change: b.previous_value === null || b.previous_value === undefined || b.previous_value === 0
        ? null : ((b.value - b.previous_value) / Math.abs(b.previous_value)) * 100,
      matched: leaves.filter((l) => l.fired).map((l) => l.leaf),
      leaves: leaves.map((l) => ({ op: l.leaf.op, value: l.leaf.value, fired: l.fired })),
    };
  }

  /**
   * POST /reports/alert-conditions/:scheduleId/run: one evaluation by the
   * R1-3 hourly worker (or a manual re-check). The service evaluates the
   * stored tree, then records the run; the database writes the hit row and
   * the owner notification when the run fires. Throws 404 when the schedule
   * has no condition set, and 422 when the stored tree is no longer valid.
   */
  async recordRun(scheduleId: string, raw: unknown) {
    if (!scheduleId || scheduleId.length > 80) throw problems.notFound();
    const b = parse(runBody, raw);
    const stored = (await this.get(scheduleId)) as { conditions: ConditionGroup; last_value: number | null; saved_view_id: string | null };
    const settings = await this.settings();
    const problem = treeProblem(stored.conditions, settings);
    if (problem) throw new ProblemException(422, 'validation_failed', { detail: problem });
    const { hit, leaves } = evaluateTree(stored.conditions, b.value, stored.last_value, settings);
    const matched = leaves.filter((l) => l.fired).map((l) => l.leaf);
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT report_alert_condition_record_run(${scheduleId}::text, ${b.value}::numeric, ${hit}::boolean,
        ${JSON.stringify(matched)}::jsonb, ${(b.channel ?? 'in_app')}::text) AS j`))[0]!.j;
  }
}
