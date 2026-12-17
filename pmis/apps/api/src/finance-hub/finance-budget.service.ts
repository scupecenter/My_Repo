import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { dayOf, monthPoints, progressAt, round2, scheduleShare, summarize, window, type EvTask } from './earned-value';

const line = z.object({
  scope: z.enum(['site', 'party']),
  ref: z.string().uuid(),
  planned: z.number().min(0).max(1_000_000_000_000),
  note: z.string().trim().max(200).optional(),
}).strict();
const budgetsSchema = z.object({
  reason: z.string().trim().min(3).max(1000),
  budgets: z.object({ currency: z.string().regex(/^[A-Z]{3}$/), lines: z.array(line).max(500) }).strict(),
}).strict();

interface BudgetLine { scope: 'site' | 'party'; ref: string; planned: number; note?: string }
interface BudgetsJson { budgets: { currency: string; lines: BudgetLine[] }; updated_at: string | null; updated_by: string | null; version: number; can_edit: boolean }

const AMOUNT = Prisma.sql`CASE WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\\.[0-9]+)?$' THEN (r.data ->> 'amount')::numeric ELSE 0 END`;

/**
 * Budget and cost tracking (0.15.673, migration 0673): the planned budget per site and per contractor or supplier (the setting
 * `finance.budgets`, edited in Settings) against the actual cost read from the Invoices register (amount of every current invoice that is not
 * Cancelled; paid = state Paid; by the invoice's site and by its supplier company `supplier_party_id`, read only). Nothing is written by the report.
 * Rows follow the caller's regions of the Invoices register, like the Finance hub card.
 */
@Injectable()
export class FinanceBudgetService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private async json(): Promise<BudgetsJson> {
    const r = await this.db.tx.$queryRaw<{ j: BudgetsJson }[]>(Prisma.sql`SELECT finance_budgets_json() AS j`);
    return r[0]!.j;
  }

  private async dto(j: BudgetsJson) {
    let updated_by: { id: string; display_name: string } | null = null;
    if (j.updated_by) {
      const u = await this.db.tx.$queryRaw<{ display_name: string }[]>(Prisma.sql`SELECT display_name FROM users WHERE id = ${j.updated_by}::uuid`);
      updated_by = { id: j.updated_by, display_name: u[0]?.display_name ?? '' };
    }
    return { budgets: j.budgets, updated_at: j.updated_at, updated_by, version: j.version, can_edit: j.can_edit };
  }

  async getSetting() {
    await this.access.regions('invoices', 'view');
    return this.dto(await this.json());
  }

  async putSetting(ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const b = parse(budgetsSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: BudgetsJson }[]>(Prisma.sql`
      SELECT admin_set_finance_budgets(${JSON.stringify(b.budgets)}::jsonb, ${b.reason}::text, ${version}::int) AS j`);
    return this.dto(r[0]!.j);
  }

  /** Planned against actual per budget line. `available` is false when the caller reads no region of the Invoices register. */
  async report() {
    const regs = await this.access.regions('invoices', 'view');
    const cfg = await this.json();
    const currency = cfg.budgets.currency;
    if (regs !== null && regs.length === 0) return { available: false, currency, lines: [], totals: null, cost_class_totals: null };
    const vis = regs === null ? Prisma.sql`true` : Prisma.sql`(r.is_global OR r.region_id = ANY(${regs}::int[]))`;
    const rows = await this.db.tx.$queryRaw<{ site_id: string | null; party_id: string | null; actual: unknown; paid: unknown; cnt: bigint }[]>(Prisma.sql`
      SELECT r.site_id::text AS site_id, nullif(r.data ->> 'supplier_party_id', '') AS party_id,
             coalesce(sum(${AMOUNT}) FILTER (WHERE coalesce(r.data ->> 'invoice_state', '') <> 'Cancelled'), 0) AS actual,
             coalesce(sum(${AMOUNT}) FILTER (WHERE r.data ->> 'invoice_state' = 'Paid'), 0) AS paid,
             count(*) FILTER (WHERE coalesce(r.data ->> 'invoice_state', '') <> 'Cancelled') AS cnt
      FROM public.register_records r
      WHERE r.register_key = 'invoices' AND ${vis}
        AND NOT EXISTS (SELECT 1 FROM public.register_records n WHERE n.entity_id = r.entity_id AND n.version_no > r.version_no)
      GROUP BY 1, 2`);
    const bySite = new Map<string, { actual: number; paid: number; count: number }>();
    const byParty = new Map<string, { actual: number; paid: number; count: number }>();
    const add = (m: Map<string, { actual: number; paid: number; count: number }>, k: string | null, x: { actual: number; paid: number; count: number }) => {
      if (!k) return;
      const c = m.get(k.toLowerCase()) ?? { actual: 0, paid: 0, count: 0 };
      c.actual += x.actual; c.paid += x.paid; c.count += x.count;
      m.set(k.toLowerCase(), c);
    };
    for (const r of rows) {
      const x = { actual: Number(r.actual), paid: Number(r.paid), count: Number(r.cnt) };
      add(bySite, r.site_id, x);
      add(byParty, r.party_id, x);
    }
    const sites = cfg.budgets.lines.filter((l) => l.scope === 'site').map((l) => l.ref);
    const parties = cfg.budgets.lines.filter((l) => l.scope === 'party').map((l) => l.ref);
    const siteNames = sites.length
      ? await this.db.tx.$queryRaw<{ id: string; code: string; name: string }[]>(Prisma.sql`SELECT id::text, site_code AS code, name FROM sites WHERE id = ANY(${sites}::uuid[])`)
      : [];
    const partyNames = parties.length
      ? await this.db.tx.$queryRaw<{ id: string; name: string }[]>(Prisma.sql`SELECT id::text, name FROM external_parties WHERE id = ANY(${parties}::uuid[])`)
      : [];
    // Earned Value (0.15.594; planned value, SPI, contractor lines, regions and trend 0.15.1369): the milestone-counting tasks of the budget sites and contractors.
    // Progress = approved share (the rule of the site map); the schedule window of PV is the earliest task start to the latest task finish.
    const today = dayOf(new Date());
    const taskRows = sites.length || parties.length
      ? await this.db.tx.$queryRaw<{ site_id: string; party_id: string | null; state: string; start: string | null; finish: string | null; approved: string | null }[]>(Prisma.sql`
          SELECT t.site_id::text AS site_id, t.external_party_id::text AS party_id, t.state::text AS state,
                 coalesce(t.planned_start, t.actual_start)::text AS start, coalesce(t.planned_date, t.due_date)::text AS finish, t.approved_date::text AS approved
          FROM task_instances t JOIN task_definitions td ON td.id = t.task_def_id
          WHERE td.counts_toward_milestone AND NOT t.is_na AND t.state NOT IN ('na', 'skipped')
            AND (t.site_id = ANY(${sites}::uuid[]) OR t.external_party_id = ANY(${parties}::uuid[]))`)
      : [];
    // Cost class per budget line (0.15.9613, migration 9613): CapEx or OpEx from pmo_budget_cost_class; a line
    // with no row is unclassified. The class never changes the planned or actual figures.
    const clsJson = await this.db.tx.$queryRaw<{ j: { classes: { scope: string; ref: string; cost_class: string }[] } }[]>(Prisma.sql`SELECT pmo07_cost_classes_json() AS j`);
    const classes = clsJson[0]!.j.classes;
    const classOf = (scope: string, ref: string) => classes.find((c) => c.scope === scope && c.ref.toLowerCase() === ref.toLowerCase())?.cost_class ?? null;
    const round2 = (n: number) => Math.round(n * 100) / 100;
    const tasksOf = (scope: 'site' | 'party', ref: string): EvTask[] => taskRows
      .filter((t) => (scope === 'site' ? t.site_id : t.party_id ?? '') === ref.toLowerCase())
      .map((t) => ({ state: t.state, start: t.start, finish: t.finish, approved: t.approved }));
    const lines = cfg.budgets.lines.map((l) => {
      const a = (l.scope === 'site' ? bySite : byParty).get(l.ref.toLowerCase()) ?? { actual: 0, paid: 0, count: 0 };
      const label = l.scope === 'site'
        ? (() => { const s = siteNames.find((x) => x.id === l.ref.toLowerCase()); return s ? `${s.code} ${s.name}` : l.ref; })()
        : (partyNames.find((x) => x.id === l.ref.toLowerCase())?.name ?? l.ref);
      const actual = Math.round(a.actual * 100) / 100;
      const paid = Math.round(a.paid * 100) / 100;
      const evs = summarize(l.planned, actual, tasksOf(l.scope, l.ref), today);
      return {
        cost_class: classOf(l.scope, l.ref),
        progress_pct: evs.progress_pct, ev: evs.ev, cpi: evs.cpi, eac: evs.eac, vac: evs.vac,
        pv: evs.pv, spi: evs.spi, start: evs.start, finish: evs.finish,
        scope: l.scope, ref: l.ref, label, note: l.note ?? null,
        planned: l.planned, actual, paid, open: Math.round((actual - paid) * 100) / 100,
        variance: Math.round((l.planned - actual) * 100) / 100,
        used_pct: l.planned > 0 ? Math.round((actual / l.planned) * 1000) / 10 : null,
        invoices: a.count,
        over: actual > l.planned,
      };
    });
    const sum = (s: 'site' | 'party', k: 'planned' | 'actual' | 'paid') => Math.round(lines.filter((l) => l.scope === s).reduce((t, l) => t + l[k], 0) * 100) / 100;
    const classSum = (cls: string | null) => lines.filter((l) => (l.cost_class ?? null) === cls).reduce((t, l) => t + Math.round(l.planned * 100), 0) / 100;
    // Roll-up by region (from the site lines; lines whose progress is unknown stay out of the EV sums and are counted).
    const siteInfo = sites.length
      ? await this.db.tx.$queryRaw<{ id: string; region_id: number; code: string; name_en: string; name_ar: string | null }[]>(Prisma.sql`
          SELECT s.id::text AS id, s.region_id, r.code, r.name_en, r.name_ar FROM sites s JOIN regions r ON r.id = s.region_id WHERE s.id = ANY(${sites}::uuid[])`)
      : [];
    const regionMap = new Map<number, { region_id: number; code: string; name_en: string; name_ar: string | null; planned: number; actual: number; pv: number; ev: number; lines: number; lines_without_progress: number }>();
    for (const l of lines) {
      if (l.scope !== 'site') continue;
      const si = siteInfo.find((x) => x.id === l.ref.toLowerCase());
      if (!si) continue;
      const r = regionMap.get(si.region_id) ?? { region_id: si.region_id, code: si.code, name_en: si.name_en, name_ar: si.name_ar, planned: 0, actual: 0, pv: 0, ev: 0, lines: 0, lines_without_progress: 0 };
      r.lines++;
      if (l.ev == null) r.lines_without_progress++;
      else { r.planned += l.planned; r.actual += l.actual; r.ev += l.ev; r.pv += l.pv ?? 0; }
      regionMap.set(si.region_id, r);
    }
    const regions = [...regionMap.values()].sort((a, b) => a.region_id - b.region_id).map((r) => ({
      ...r, planned: round2(r.planned), actual: round2(r.actual), pv: round2(r.pv), ev: round2(r.ev),
      cpi: r.actual > 0 ? round2(r.ev / r.actual) : null, spi: r.pv > 0 ? round2(r.ev / r.pv) : null,
    }));
    // Trend: the site lines together, 12 month ends up to today: planned value, earned value and the cumulative actual cost (invoices without a valid date count in the last point).
    const monthly = sites.length
      ? await this.db.tx.$queryRaw<{ site_id: string; ym: string | null; amount: unknown }[]>(Prisma.sql`
          SELECT r.site_id::text AS site_id,
                 CASE WHEN r.data ->> 'invoice_date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN substr(r.data ->> 'invoice_date', 1, 7) END AS ym,
                 coalesce(sum(${AMOUNT}), 0) AS amount
          FROM public.register_records r
          WHERE r.register_key = 'invoices' AND ${vis} AND r.site_id = ANY(${sites}::uuid[]) AND coalesce(r.data ->> 'invoice_state', '') <> 'Cancelled'
            AND NOT EXISTS (SELECT 1 FROM public.register_records n WHERE n.entity_id = r.entity_id AND n.version_no > r.version_no)
          GROUP BY 1, 2`)
      : [];
    const points = monthPoints(today, 12);
    const siteLines = lines.filter((l) => l.scope === 'site');
    const trend = points.map((pt, i) => {
      let pv = 0; let ev = 0;
      for (const l of siteLines) {
        const tk = tasksOf('site', l.ref);
        const p = progressAt(tk, pt.asOf, today);
        const sh = scheduleShare(window(tk), pt.asOf);
        if (p != null) ev += l.planned * p;
        if (sh != null) pv += l.planned * sh;
      }
      const ac = monthly.filter((m) => (m.ym == null ? i === points.length - 1 : m.ym <= pt.month)).reduce((t, m) => t + Number(m.amount), 0);
      return { month: pt.month, pv: round2(pv), ev: round2(ev), ac: round2(ac) };
    });
    return {
      available: true, currency, lines, regions, trend,
      totals: {
        site: { planned: sum('site', 'planned'), actual: sum('site', 'actual'), paid: sum('site', 'paid') },
        party: { planned: sum('party', 'planned'), actual: sum('party', 'actual'), paid: sum('party', 'paid') },
      },
      cost_class_totals: { capex: classSum('capex'), opex: classSum('opex'), unclassified: classSum(null) },
    };
  }
}
