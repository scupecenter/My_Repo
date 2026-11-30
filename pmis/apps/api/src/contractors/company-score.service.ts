import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Tx } from '../db/db.service';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { problems } from '../common/problem';
import { emptyFlow, FACTORS, MEASURES, scoreOf, type CustomFactor, type Flow, type ManualAdjustment, type PerfRow, type ScoreConfig, type Weights } from './company-score.engine';
import { monthStart, withTrend, type HistoryRow } from './company-score.history';
import { ContractorPerformanceService } from './contractor-performance.service';

const uuid = z.string().uuid();
const weightsSchema = z.object(Object.fromEntries(FACTORS.map((f) => [f, z.number().int().min(0).max(100)])) as Record<string, z.ZodNumber>).strict();
const configBody = z.object({
  reason: z.string().trim().min(3).max(1000), weights: weightsSchema, adjust_bound: z.union([z.literal(5), z.literal(10), z.literal(20), z.literal(100)]), delay_ceiling: z.number().int().min(1).max(3650),
  grace_days: z.number().int().min(0).max(365), cost_ceiling_pct: z.number().int().min(1).max(100),
}).strict();
const customBody = z.object({
  reason: z.string().trim().min(3).max(1000),
  factors: z.array(z.object({
    code: z.string().regex(/^[a-z][a-z0-9_]{1,30}$/), label_en: z.string().trim().min(1).max(80), label_ar: z.string().trim().min(1).max(80),
    measure: z.enum(MEASURES), good: z.number().min(-100000).max(100000), bad: z.number().min(-100000).max(100000),
    weight: z.number().int().min(1).max(50), party_types: z.array(z.string().regex(/^[a-z_]{2,30}$/)).max(10), enabled: z.boolean(),
  }).strict()).max(20),
}).strict();
const freezeBody = z.object({ period: z.string().refine((v) => monthStart(v) !== null, 'YYYY-MM'), reason: z.string().trim().min(3).max(1000) }).strict();
const adjustBody = z.object({ points: z.number().int().min(-100).max(100), reason: z.string().trim().min(3).max(1000) }).strict();

interface CustomJson { factors: CustomFactor[]; version: number; updated_at: string; can_edit: boolean }
interface ConfigJson { weights: Weights; adjust_bound: number; delay_ceiling: number; grace_days: number; cost_ceiling_pct: number; version: number; updated_at: string; can_edit: boolean }

/**
 * Company score (K5, migration 0878), computed on read from the contractor performance report and the manual input. The ranking and the page of one company
 * read the same engine, so the dashboard scorecard and this screen never disagree.
 *   GET /reports/company-score, GET /companies/{party_id}/score   contractors view
 *   GET/PUT /settings/company-score                               weights, adjustment bound, delay ceiling (settings edit, all regions, reason, If-Match)
 *   POST /companies/{party_id}/score/adjustment                   bounded manual adjustment with a reason (settings edit, all regions)
 */
@Injectable()
export class CompanyScoreService {
  constructor(private readonly db: DbService, private readonly access: AccessService, private readonly perf: ContractorPerformanceService) {}

  private async configJson(): Promise<ConfigJson> {
    const r = await this.db.tx.$queryRaw<{ j: ConfigJson }[]>(Prisma.sql`SELECT company_score_config_json() AS j`);
    return r[0]!.j;
  }

  async getConfig(auth: AuthContext) {
    await this.access.requireModuleView(auth, 'contractors');
    return this.configJson();
  }

  async putConfig(ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const b = parse(configBody, raw);
    const r = await this.db.tx.$queryRaw<{ j: ConfigJson }[]>(Prisma.sql`
      SELECT admin_set_company_score_config(${JSON.stringify(b.weights)}::jsonb, ${b.adjust_bound}::int, ${b.delay_ceiling}::int, ${b.grace_days}::int, ${b.cost_ceiling_pct}::int, ${b.reason}::text, ${version}::int) AS j`);
    return r[0]!.j;
  }

  /** The flow of every company (or one) from the records the caller may read: SLA tasks, access permits, assignment dates, PO value and the penalty rate. */
  private async flows(party: string | null, cfg: ScoreConfig, thresholds: unknown): Promise<Map<string, Flow>> {
    const out = new Map<string, Flow>();
    const get = (id: string) => out.get(id) ?? (out.set(id, emptyFlow()), out.get(id)!);
    const tasks = await this.db.tx.$queryRaw<{ id: string; site_id: string; party_id: string; start: string | null; late: number }[]>(Prisma.sql`
      SELECT t.id::text AS id, t.site_id::text AS site_id, t.external_party_id::text AS party_id, t.actual_start::text AS start,
             CASE WHEN t.sla_end_date IS NOT NULL THEN greatest(0, t.sla_end_date - coalesce(t.due_date, t.sla_target_date))
                  ELSE greatest(0, CURRENT_DATE - coalesce(t.due_date, t.sla_target_date)) END::int AS late
        FROM task_instances t LEFT JOIN sla_rules r ON r.id = t.sla_rule_id
       WHERE t.external_party_id IS NOT NULL AND NOT t.is_na AND coalesce(r.pending_confirmation, false) = false
         AND coalesce(t.due_date, t.sla_target_date) IS NOT NULL AND (${party}::uuid IS NULL OR t.external_party_id = ${party}::uuid)`);
    const access = await this.db.tx.$queryRaw<{ site_id: string; d: string }[]>(Prisma.sql`
      SELECT p.site_id::text AS site_id, min(p.valid_from)::text AS d FROM permit_records p JOIN permit_types pt ON pt.code = p.permit_type
       WHERE pt.kind = 'access' AND lower(coalesce(p.status, '')) = 'approved' AND p.valid_from IS NOT NULL GROUP BY p.site_id`);
    const assigned = await this.db.tx.$queryRaw<{ task_id: string; assigned_at: Date }[]>(Prisma.sql`SELECT task_id::text AS task_id, assigned_at FROM company_score_assign_dates()`);
    const accessBy = new Map(access.map((a) => [a.site_id, a.d]));
    const assignedBy = new Map(assigned.map((a) => [a.task_id, a.assigned_at]));
    const day = (d: string | Date) => Math.floor(new Date(d).getTime() / 86400000);
    const perSite = new Map<string, { party: string; start: number | null; assigned: number | null }>();
    for (const t of tasks) {
      const f = get(t.party_id);
      f.tasks += 1;
      if (t.late > 0) { f.late_tasks += 1; f.late_days += t.late; }
      const k = `${t.party_id}|${t.site_id}`;
      const cur = perSite.get(k) ?? { party: t.party_id, start: null, assigned: null };
      if (t.start) { const s = day(t.start); cur.start = cur.start === null || s < cur.start ? s : cur.start; }
      const as = assignedBy.get(t.id);
      if (as) { const a = day(as); cur.assigned = cur.assigned === null || a < cur.assigned ? a : cur.assigned; }
      perSite.set(k, cur);
    }
    const today = day(new Date());
    const toStart = new Map<string, number[]>();
    const toAccess = new Map<string, number[]>();
    for (const [k, v] of perSite) {
      const acc = accessBy.get(k.split('|')[1]!);
      if (!acc) continue; // no access date: this site says nothing about the company
      const a = day(acc);
      const f = get(v.party);
      f.sites += 1;
      const wait = v.start === null ? today - a : Math.max(0, v.start - a);
      if (wait <= cfg.grace_days) f.started_in_time += 1;
      if (v.start !== null) toStart.set(v.party, [...(toStart.get(v.party) ?? []), wait]);
      if (v.assigned !== null) toAccess.set(v.party, [...(toAccess.get(v.party) ?? []), Math.max(0, a - v.assigned)]);
    }
    const avg = (xs: number[] | undefined) => (xs?.length ? Math.round((xs.reduce((p, c) => p + c, 0) / xs.length) * 10) / 10 : null);
    for (const [id, f] of out) { f.avg_days_access_to_start = avg(toStart.get(id)); f.avg_days_assigned_to_access = avg(toAccess.get(id)); }
    // PO value of the orders (column added by K2b) and the daily penalty rate (setting of the SLA penalty), when they exist
    const col = await this.db.tx.$queryRaw<{ n: number }[]>(Prisma.sql`SELECT count(*)::int AS n FROM information_schema.columns WHERE table_name = 'procurement_records' AND column_name = 'po_value'`);
    if (col[0]!.n > 0) {
      const po = await this.db.tx.$queryRaw<{ party_id: string; v: string }[]>(Prisma.sql`
        SELECT external_party_id::text AS party_id, sum(po_value)::text AS v FROM procurement_records WHERE external_party_id IS NOT NULL AND po_value IS NOT NULL GROUP BY external_party_id`);
      for (const r of po) if (out.has(r.party_id)) out.get(r.party_id)!.po_value = Number(r.v);
    }
    const pen = (thresholds as { penalty?: { rate_per_day?: number; currency?: string; overrides?: Record<string, number | { rate_per_day?: number }> } } | null)?.penalty;
    if (pen && typeof pen.rate_per_day === 'number') {
      for (const [id, f] of out) {
        const o = pen.overrides?.[id];
        const rate = typeof o === 'number' ? o : o && typeof o.rate_per_day === 'number' ? o.rate_per_day : pen.rate_per_day;
        f.rate_per_day = rate;
        f.currency = pen.currency ?? null;
      }
    }
    return out;
  }

  private async scores(party: string | null) {
    const rep = await this.perf.reportData();
    const cj = await this.configJson();
    const cfg: ScoreConfig = { weights: cj.weights, adjust_bound: cj.adjust_bound, delay_ceiling: cj.delay_ceiling, grace_days: cj.grace_days, cost_ceiling_pct: cj.cost_ceiling_pct, min_sample: rep.thresholds.min_sample };
    const man = await this.db.tx.$queryRaw<{ j: { adjustments: ManualAdjustment[] } }[]>(Prisma.sql`SELECT company_score_manual_json(${party}::uuid) AS j`);
    const { adjustments } = man[0]!.j;
    const cu = await this.db.tx.$queryRaw<{ j: { factors: CustomFactor[] } }[]>(Prisma.sql`SELECT company_score_custom_json() AS j`);
    const custom = cu[0]!.j.factors;
    const flows = await this.flows(party, cfg, rep.thresholds);
    const rows = (rep.items as unknown as PerfRow[]).filter((r) => !party || r.party_id === party);
    const items = rows.map((r) => scoreOf(r, flows.get(r.party_id) ?? emptyFlow(), cfg, adjustments.find((a) => a.party_id === r.party_id) ?? null, custom));
    return { cfg, items };
  }

  /** K7: freeze the score of every active company as the month `period` (YYYY-MM). Needs the settings edit right for all regions, a reason; a month already frozen for a company is skipped. */
  async freeze(raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const b = parse(freezeBody, raw);
    const rows = await this.frozenRows();
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT admin_company_score_freeze(${monthStart(b.period)}::date, ${JSON.stringify(rows)}::jsonb, ${b.reason}::text) AS j`);
    return r[0]!.j;
  }

  /** The rows to freeze now: every active company, best first, with its rank. */
  private async frozenRows() {
    const { items } = await this.scores(null);
    items.sort((x, y) => (y.total ?? -1) - (x.total ?? -1) || x.name.localeCompare(y.name));
    const ranked = items.filter((i) => i.total !== null).length;
    return items.map((i, n) => ({ party_id: i.party_id, total: i.total, base: i.base, rank: i.total === null ? null : n + 1, rank_of: ranked, factors: i.factors, adjustment: i.adjustment }));
  }

  /**
   * The month-end freeze of the daily job (K7). `tx` is the job transaction (context via job, name company_score_freeze). Does nothing when the month is already frozen.
   * The job context has no person and no region scope, so before it freezes it counts the rows of the tables the score reads and compares them with the real counts
   * (company_score_probe, definer); if any count differs the score would be built from rows the job could not see, so it throws and nothing is written (the job run is
   * recorded as failed and raises the job_failed alert). Returns the rows written.
   */
  async freezeMonthForJob(tx: Tx, period: string): Promise<number> {
    const done = await tx.$queryRaw<{ f: boolean }[]>(Prisma.sql`SELECT company_score_period_frozen(${period}::date) AS f`);
    if (done[0]!.f) return 0;
    return this.db.runIn(tx, async () => {
      const probe = (await tx.$queryRaw<{ j: Record<string, number> }[]>(Prisma.sql`SELECT company_score_probe() AS j`))[0]!.j;
      const seen = (await tx.$queryRaw<{ task_instances: bigint; issues: bigint; register_records: bigint; permit_records: bigint }[]>(Prisma.sql`
        SELECT (SELECT count(*) FROM task_instances) AS task_instances, (SELECT count(*) FROM issues) AS issues,
               (SELECT count(*) FROM register_records) AS register_records, (SELECT count(*) FROM permit_records) AS permit_records`))[0]!;
      for (const k of Object.keys(probe)) {
        if (Number((seen as unknown as Record<string, bigint>)[k]) !== Number(probe[k])) throw new Error(`company score freeze skipped: the job sees ${String((seen as unknown as Record<string, bigint>)[k])} of ${probe[k]} rows of ${k}`);
      }
      const rows = await this.frozenRows();
      const r = await tx.$queryRaw<{ j: { written: number } }[]>(Prisma.sql`SELECT company_score_freeze_job(${period}::date, ${JSON.stringify(rows)}::jsonb) AS j`);
      return Number(r[0]!.j.written);
    });
  }

  /** K7: the frozen months of one company, newest first, each with its change against the month before. */
  async history(auth: AuthContext, party: string, months?: string) {
    await this.access.requireModuleView(auth, 'contractors');
    const id = parse(uuid, party);
    const limit = Math.max(1, Math.min(60, Number.parseInt(months ?? '24', 10) || 24));
    const r = await this.db.tx.$queryRaw<{ j: HistoryRow[] }[]>(Prisma.sql`SELECT company_score_history_json(${id}::uuid, NULL::date, ${limit}::int) AS j`);
    return { items: withTrend(r[0]!.j) };
  }

  /** K7: the ranking as frozen for one month (YYYY-MM), best first. */
  async historyOfMonth(auth: AuthContext, period: string) {
    await this.access.requireModuleView(auth, 'contractors');
    const start = monthStart(parse(z.string(), period));
    if (!start) throw problems.badRequest('period must be YYYY-MM.');
    const r = await this.db.tx.$queryRaw<{ j: HistoryRow[] }[]>(Prisma.sql`SELECT company_score_history_json(NULL::uuid, ${start}::date, 1000::int) AS j`);
    return { period, items: r[0]!.j };
  }

  /** K8: the custom factors with their version, and the closed list of measures they may read. */
  async getCustom(auth: AuthContext) {
    await this.access.requireModuleView(auth, 'contractors');
    const r = await this.db.tx.$queryRaw<{ j: CustomJson }[]>(Prisma.sql`SELECT company_score_custom_json() AS j`);
    return { ...r[0]!.j, measures: MEASURES };
  }

  async putCustom(ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const b = parse(customBody, raw);
    const r = await this.db.tx.$queryRaw<{ j: CustomJson }[]>(Prisma.sql`
      SELECT admin_set_company_score_custom(${JSON.stringify(b.factors)}::jsonb, ${b.reason}::text, ${version}::int) AS j`);
    return { ...r[0]!.j, measures: MEASURES };
  }

  /** The ranking: best total first, a company without enough data last. */
  async ranking(auth: AuthContext) {
    await this.access.requireModuleView(auth, 'contractors');
    const { cfg, items } = await this.scores(null);
    items.sort((a, b) => (b.total ?? -1) - (a.total ?? -1) || a.name.localeCompare(b.name));
    return { as_of: new Date().toISOString(), weights: cfg.weights, adjust_bound: cfg.adjust_bound, grace_days: cfg.grace_days, items };
  }

  async one(auth: AuthContext, party: string) {
    await this.access.requireModuleView(auth, 'contractors');
    const id = parse(uuid, party);
    const { cfg, items } = await this.scores(id);
    if (!items[0]) throw problems.notFound('The company does not exist or is not active.');
    return { as_of: new Date().toISOString(), weights: cfg.weights, adjust_bound: cfg.adjust_bound, ...items[0] };
  }

  async setAdjustment(party: string, raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const id = parse(uuid, party);
    const b = parse(adjustBody, raw);
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT company_score_set_adjustment(${id}::uuid, ${b.points}::int, ${b.reason}::text) AS j`);
    return r[0]!.j;
  }
}
