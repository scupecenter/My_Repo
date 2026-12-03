import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

const line = z.object({
  scope: z.enum(['site', 'party']),
  ref: z.string().uuid(),
  planned: z.number().min(0).max(1_000_000_000_000),
  note: z.string().trim().max(200).optional(),
  category: z.string().trim().min(1).max(80).optional(),
}).strict();
const rateRow = z.object({ role: z.string().trim().min(1).max(80), hourly: z.number().min(0).max(1_000_000), active: z.boolean().optional() }).strict();
const ratesSchema = z.object({ reason: z.string().trim().min(3).max(1000), rates: z.object({ rates: z.array(rateRow).max(200) }).strict() }).strict();
const budgetsSchema = z.object({
  reason: z.string().trim().min(3).max(1000),
  budgets: z.object({ currency: z.string().regex(/^[A-Z]{3}$/), lines: z.array(line).max(500) }).strict(),
}).strict();

interface BudgetLine { scope: 'site' | 'party'; ref: string; planned: number; note?: string; category?: string }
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

  /** 1840: the hourly rate per role (System Admin or a delegate of settings view; the database refuses anyone else). */
  async getRates() {
    await this.access.requireAdmin('settings', 'view');
    const r = await this.db.tx.$queryRaw<{ j: Record<string, unknown> & { version: number } }[]>(Prisma.sql`SELECT finance_rates_json() AS j`);
    return r[0]!.j;
  }

  async putRates(ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const b = parse(ratesSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: Record<string, unknown> & { version: number } }[]>(Prisma.sql`
      SELECT admin_set_finance_rates(${JSON.stringify(b.rates)}::jsonb, ${b.reason}::text, ${version}::int) AS j`);
    return r[0]!.j;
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
    if (regs !== null && regs.length === 0) return { available: false, currency, advances_included: false, committed_included: false, labor_included: false, equipment: [], by_category: [], lines: [], totals: null };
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
    // Actual cost = invoices + (disbursed - returned advances): the net amount of the approved advances of a site is cost already
    // out of the cash box. Only for a caller who also reads the Advances register (the finance reader rule); otherwise the actual stays invoices only and
    // `advances_included` says so. Party lines never carry advances (an advance has no supplier).
    const advRegs = await this.access.regions('financial_advances', 'view');
    const advancesIncluded = advRegs === null || advRegs.length > 0;
    const advBySite = new Map<string, number>();
    if (advancesIncluded) {
      const advVis = advRegs === null ? Prisma.sql`true` : Prisma.sql`(a.is_global OR a.region_id = ANY(${advRegs}::int[]))`;
      const NUM = (col: string) => Prisma.sql`CASE WHEN a.data ->> ${col} ~ '^-?[0-9]+(\\.[0-9]+)?$' THEN (a.data ->> ${col})::numeric ELSE 0 END`;
      const adv = await this.db.tx.$queryRaw<{ site_id: string | null; net: unknown }[]>(Prisma.sql`
        WITH latest AS (
          SELECT DISTINCT ON (a.entity_id) a.* FROM public.register_records a
          WHERE a.register_key = 'financial_advances' AND a.state = 'approved' AND ${advVis}
          ORDER BY a.entity_id, a.version_no DESC),
        adv AS (SELECT entity_id, site_id, ${NUM('disbursed_amount')} AS disbursed FROM latest a WHERE a.record_type = 'advance'),
        ret AS (SELECT a.data ->> 'advance_id' AS advance_id, sum(${NUM('returned_amount')}) AS returned FROM latest a WHERE a.record_type = 'settlement' GROUP BY 1)
        SELECT adv.site_id::text AS site_id, coalesce(sum(adv.disbursed - coalesce(ret.returned, 0)), 0) AS net
        FROM adv LEFT JOIN ret ON ret.advance_id = adv.entity_id::text
        GROUP BY adv.site_id`);
      for (const r of adv) if (r.site_id) advBySite.set(r.site_id.toLowerCase(), Number(r.net));
    }
    const sites = cfg.budgets.lines.filter((l) => l.scope === 'site').map((l) => l.ref);
    const parties = cfg.budgets.lines.filter((l) => l.scope === 'party').map((l) => l.ref);
    const siteNames = sites.length
      ? await this.db.tx.$queryRaw<{ id: string; code: string; name: string }[]>(Prisma.sql`SELECT id::text, site_code AS code, name FROM sites WHERE id = ANY(${sites}::uuid[])`)
      : [];
    const partyNames = parties.length
      ? await this.db.tx.$queryRaw<{ id: string; name: string }[]>(Prisma.sql`SELECT id::text, name FROM external_parties WHERE id = ANY(${parties}::uuid[])`)
      : [];
    // Earned Value: the progress of a site is its weighted progress of the Project Status weight tree (the same engine and weights as the dashboard card,
    // `dash_project_status` grouped by site), not a share of tasks. The engine runs once for all budget sites; a site with no measured items has no progress
    // (EV and CPI show a dash). The engine follows the caller's dashboard rights, so without them the progress stays empty.
    const progress = new Map<string, number>();
    if (sites.length) {
      await this.db.tx.$queryRaw(Prisma.sql`SELECT set_config('pmis.dash_sites', ${sites.join(',')}::text, true)`);
      try {
        const r = await this.db.tx.$queryRaw<{ r: { rows?: { key?: string; progress_pct?: number | string | null }[] } }[]>(Prisma.sql`
          SELECT dash_project_status(NULL::date, NULL::int, NULL::uuid, 'site'::text, NULL::uuid, false::boolean) AS r`);
        for (const row of r[0]?.r?.rows ?? []) if (row.key && row.progress_pct != null) progress.set(String(row.key), Number(row.progress_pct));
      } finally {
        await this.db.tx.$queryRaw(Prisma.sql`SELECT set_config('pmis.dash_sites', '', true)`);
      }
    }
    // Contract value (1053): the typed amount of the active contracts of a contractor or supplier, in the budget currency. A contract in another currency is
    // not converted: it is counted in `contract_other_currency` so the table can say so. Same reader rule as the report (Invoices register view).
    const contractBy = new Map<string, { value: number; other: number }>();
    if (parties.length) {
      const cr = await this.db.tx.$queryRaw<{ party_id: string; amount: unknown; currency: string | null }[]>(Prisma.sql`
        SELECT party_id::text AS party_id, amount, currency FROM public.external_party_contracts
        WHERE party_id = ANY(${parties}::uuid[]) AND status = 'active' AND amount IS NOT NULL`);
      for (const c of cr) {
        const k = c.party_id.toLowerCase();
        const cur = contractBy.get(k) ?? { value: 0, other: 0 };
        if (!c.currency || c.currency === currency) cur.value += Number(c.amount); else cur.other += 1;
        contractBy.set(k, cur);
      }
    }
    // Committed cost (1054): the order value (po_value, po_currency) of the approved, current, not Cancelled procurement orders of a site or of a contractor or
    // supplier. Another currency is not converted: it is counted in `committed_other_currency`. Only for callers who read the Procurement register
    // (`committed_included`), by their regions, as for advances.
    const procRegs = await this.access.regions('procurement', 'view');
    const committedIncluded = procRegs === null || procRegs.length > 0;
    const commBySite = new Map<string, { value: number; other: number }>();
    const commByParty = new Map<string, { value: number; other: number }>();
    if (committedIncluded) {
      const pVis = procRegs === null ? Prisma.sql`true` : Prisma.sql`(p.is_global OR p.region_id = ANY(${procRegs}::int[]))`;
      const po = await this.db.tx.$queryRaw<{ site_id: string | null; party_id: string | null; cur: string | null; v: unknown }[]>(Prisma.sql`
        WITH latest AS (
          SELECT DISTINCT ON (p.entity_id) p.* FROM public.register_records p
          WHERE p.register_key = 'procurement' AND p.state = 'approved' AND ${pVis}
          ORDER BY p.entity_id, p.version_no DESC)
        SELECT p.site_id::text AS site_id, p.external_party_id::text AS party_id, nullif(p.data ->> 'po_currency', '') AS cur,
               sum(CASE WHEN p.data ->> 'po_value' ~ '^-?[0-9]+(\\.[0-9]+)?$' THEN (p.data ->> 'po_value')::numeric ELSE 0 END) AS v
        FROM latest p
        WHERE coalesce(p.data ->> 'order_status', '') <> 'Cancelled' AND p.data ->> 'po_value' ~ '^-?[0-9]+(\\.[0-9]+)?$'
        GROUP BY 1, 2, 3`);
      const addC = (m: Map<string, { value: number; other: number }>, k: string | null, cur: string | null, v: number) => {
        if (!k) return;
        const c = m.get(k.toLowerCase()) ?? { value: 0, other: 0 };
        if (!cur || cur === currency) c.value += v; else c.other += 1;
        m.set(k.toLowerCase(), c);
      };
      for (const r of po) { addC(commBySite, r.site_id, r.cur, Number(r.v)); addC(commByParty, r.party_id, r.cur, Number(r.v)); }
    }
    // Equipment cost (1055): the purchase cost of a tool or equipment item (its own field) plus the invoices that name it (`equipment_id` of the Invoices
    // register, current and not Cancelled, within the caller's Invoices regions). Only for callers who read the Tools and equipment register, by their regions.
    // An item with neither a purchase cost nor a linked invoice is not listed. A purchase in another currency is flagged, not converted.
    const eqRegs = await this.access.regions('tools_equipment', 'view');
    const equipment: { entity_id: string; equipment_no: string; name: string; purchase_cost: number | null; purchase_other_currency: boolean; invoiced: number; invoices: number; total: number }[] = [];
    if (eqRegs === null || eqRegs.length > 0) {
      const eVis = eqRegs === null ? Prisma.sql`true` : Prisma.sql`(e.is_global OR e.region_id = ANY(${eqRegs}::int[]))`;
      const iVis = regs === null ? Prisma.sql`true` : Prisma.sql`(r.is_global OR r.region_id = ANY(${regs}::int[]))`;
      const eq = await this.db.tx.$queryRaw<{ entity_id: string; equipment_no: string | null; name: string | null; cost: unknown; cur: string | null; inv: unknown; cnt: bigint }[]>(Prisma.sql`
        WITH items AS (
          SELECT DISTINCT ON (e.entity_id) e.* FROM public.register_records e
          WHERE e.register_key = 'tools_equipment' AND e.state = 'approved' AND ${eVis}
          ORDER BY e.entity_id, e.version_no DESC),
        linked AS (
          SELECT r.data ->> 'equipment_id' AS eid, sum(${AMOUNT}) AS inv, count(*) AS cnt FROM public.register_records r
          WHERE r.register_key = 'invoices' AND ${iVis} AND coalesce(r.data ->> 'invoice_state', '') <> 'Cancelled' AND coalesce(r.data ->> 'equipment_id', '') <> ''
            AND NOT EXISTS (SELECT 1 FROM public.register_records n WHERE n.entity_id = r.entity_id AND n.version_no > r.version_no)
          GROUP BY 1)
        SELECT e.entity_id::text AS entity_id, e.data ->> 'equipment_no' AS equipment_no, e.data ->> 'name' AS name,
               CASE WHEN e.data ->> 'purchase_cost' ~ '^-?[0-9]+(\\.[0-9]+)?$' THEN (e.data ->> 'purchase_cost')::numeric END AS cost,
               nullif(e.data ->> 'purchase_currency', '') AS cur, coalesce(l.inv, 0) AS inv, coalesce(l.cnt, 0) AS cnt
        FROM items e LEFT JOIN linked l ON l.eid = e.entity_id::text
        WHERE l.eid IS NOT NULL OR e.data ->> 'purchase_cost' ~ '^-?[0-9]+(\\.[0-9]+)?$'
        ORDER BY e.data ->> 'equipment_no' LIMIT 500`);
      for (const x of eq) {
        const other = x.cost != null && !!x.cur && x.cur !== currency;
        const pc = x.cost != null && !other ? Number(x.cost) : null;
        equipment.push({ entity_id: x.entity_id, equipment_no: x.equipment_no ?? '', name: x.name ?? '', purchase_cost: pc, purchase_other_currency: other,
          invoiced: Math.round(Number(x.inv) * 100) / 100, invoices: Number(x.cnt), total: Math.round(((pc ?? 0) + Number(x.inv)) * 100) / 100 });
      }
    }
    // Labor cost (1840): hours x the hourly rate of the person's role, per site, TOTALS only (time_cost_by_site returns no person, task, date or note).
    // Shown beside the actual cost, not added to it. Needs the Invoices view (this report) and the time tracking table; before 1452 there is none.
    const labor = new Map<string, { hours: number; cost: number; unpriced: number }>();
    let laborIncluded = false;
    if (sites.length) {
      const has = await this.db.tx.$queryRaw<{ n: number }[]>(Prisma.sql`SELECT count(*)::int AS n FROM pg_proc WHERE proname = 'time_cost_by_site'`);
      if ((has[0]?.n ?? 0) > 0) {
        const lr = await this.db.tx.$queryRaw<{ j: { site_id: string; hours: number; cost: number; unpriced_hours: number }[] }[]>(Prisma.sql`
          SELECT time_cost_by_site(${sites}::uuid[], '2000-01-01'::date, (now() AT TIME ZONE 'UTC')::date) AS j`);
        laborIncluded = true;
        for (const x of lr[0]?.j ?? []) labor.set(x.site_id.toLowerCase(), { hours: Number(x.hours), cost: Number(x.cost), unpriced: Number(x.unpriced_hours) });
      }
    }
    // Earned Value (0.15.594): the progress of a site is the share of its milestone-counting tasks that are approved (the rule of the site map).
    const progress = sites.length
      ? await this.db.tx.$queryRaw<{ site_id: string; total: bigint; done: bigint }[]>(Prisma.sql`
          SELECT t.site_id::text AS site_id,
                 count(*) FILTER (WHERE td.counts_toward_milestone AND NOT t.is_na AND t.state NOT IN ('na', 'skipped')) AS total,
                 count(*) FILTER (WHERE td.counts_toward_milestone AND t.state = 'approved') AS done
          FROM task_instances t JOIN task_definitions td ON td.id = t.task_def_id
          WHERE t.site_id = ANY(${sites}::uuid[]) GROUP BY t.site_id`)
      : [];
    const round2 = (n: number) => Math.round(n * 100) / 100;
    const lines = cfg.budgets.lines.map((l) => {
      const a = (l.scope === 'site' ? bySite : byParty).get(l.ref.toLowerCase()) ?? { actual: 0, paid: 0, count: 0 };
      const label = l.scope === 'site'
        ? (() => { const s = siteNames.find((x) => x.id === l.ref.toLowerCase()); return s ? `${s.code} ${s.name}` : l.ref; })()
        : (partyNames.find((x) => x.id === l.ref.toLowerCase())?.name ?? l.ref);
      const advances = l.scope === 'site' ? Math.round((advBySite.get(l.ref.toLowerCase()) ?? 0) * 100) / 100 : 0;
      const invoiced = Math.round(a.actual * 100) / 100;
      const actual = Math.round((a.actual + advances) * 100) / 100;
      const paid = Math.round((a.paid + advances) * 100) / 100;
      const siteCode = l.scope === 'site' ? siteNames.find((x) => x.id === l.ref.toLowerCase())?.code : undefined;
      const prog = siteCode ? progress.get(siteCode) : undefined;
      const progress_pct = prog == null ? null : Math.round(prog * 10) / 10;
      const actual = Math.round(a.actual * 100) / 100;
      const paid = Math.round(a.paid * 100) / 100;
      const pr = l.scope === 'site' ? progress.find((x) => x.site_id === l.ref.toLowerCase()) : undefined;
      const progress_pct = pr && Number(pr.total) > 0 ? Math.round((Number(pr.done) * 1000) / Number(pr.total)) / 10 : null;
      const ev = progress_pct == null ? null : round2((l.planned * progress_pct) / 100);
      const cpi = ev == null || actual <= 0 ? null : Math.round((ev / actual) * 100) / 100;
      const eac = cpi == null || cpi <= 0 ? null : round2(l.planned / cpi);
      return {
        progress_pct, ev, cpi, eac, vac: eac == null ? null : round2(l.planned - eac),
        scope: l.scope, ref: l.ref, label, note: l.note ?? null, category: l.category ?? null,
        scope: l.scope, ref: l.ref, label, note: l.note ?? null,
        planned: l.planned, actual, paid, open: Math.round((actual - paid) * 100) / 100,
        variance: Math.round((l.planned - actual) * 100) / 100,
        used_pct: l.planned > 0 ? Math.round((actual / l.planned) * 1000) / 10 : null,
        contract_value: l.scope === 'party' && contractBy.has(l.ref.toLowerCase()) ? round2(contractBy.get(l.ref.toLowerCase())!.value) : null,
        contract_other_currency: l.scope === 'party' ? (contractBy.get(l.ref.toLowerCase())?.other ?? 0) : 0,
        committed: committedIncluded && (l.scope === 'site' ? commBySite : commByParty).has(l.ref.toLowerCase()) ? round2((l.scope === 'site' ? commBySite : commByParty).get(l.ref.toLowerCase())!.value) : null,
        committed_other_currency: (l.scope === 'site' ? commBySite : commByParty).get(l.ref.toLowerCase())?.other ?? 0,
        labor_hours: l.scope === 'site' ? (labor.get(l.ref.toLowerCase())?.hours ?? null) : null,
        labor_cost: l.scope === 'site' ? (labor.get(l.ref.toLowerCase())?.cost ?? null) : null,
        labor_unpriced_hours: l.scope === 'site' ? (labor.get(l.ref.toLowerCase())?.unpriced ?? null) : null,
        invoices: a.count, invoiced, advances,
        over: actual > l.planned,
      };
    });
    const catMap = new Map<string, { category: string; planned: number; actual: number; paid: number }>();
    for (const l of lines) {
      const k = l.category ?? '';
      const c = catMap.get(k) ?? { category: k, planned: 0, actual: 0, paid: 0 };
      c.planned = round2(c.planned + l.planned); c.actual = round2(c.actual + l.actual); c.paid = round2(c.paid + l.paid);
      catMap.set(k, c);
    }
    const byCategory = [...catMap.values()].sort((a, b) => (a.category === '' ? 1 : b.category === '' ? -1 : a.category.localeCompare(b.category)));
    const sum = (s: 'site' | 'party', k: 'planned' | 'actual' | 'paid') => Math.round(lines.filter((l) => l.scope === s).reduce((t, l) => t + l[k], 0) * 100) / 100;
    return {
      available: true, currency, advances_included: advancesIncluded, committed_included: committedIncluded, labor_included: laborIncluded, equipment, by_category: byCategory, lines,
      totals: {
        site: { planned: sum('site', 'planned'), actual: sum('site', 'actual'), paid: sum('site', 'paid') },
        party: { planned: sum('party', 'planned'), actual: sum('party', 'actual'), paid: sum('party', 'paid') },
      },
    };
  }
}
