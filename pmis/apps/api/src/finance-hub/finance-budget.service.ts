import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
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
    if (regs !== null && regs.length === 0) return { available: false, currency, advances_included: false, lines: [], totals: null };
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
      const pr = l.scope === 'site' ? progress.find((x) => x.site_id === l.ref.toLowerCase()) : undefined;
      const progress_pct = pr && Number(pr.total) > 0 ? Math.round((Number(pr.done) * 1000) / Number(pr.total)) / 10 : null;
      const ev = progress_pct == null ? null : round2((l.planned * progress_pct) / 100);
      const cpi = ev == null || actual <= 0 ? null : Math.round((ev / actual) * 100) / 100;
      const eac = cpi == null || cpi <= 0 ? null : round2(l.planned / cpi);
      return {
        progress_pct, ev, cpi, eac, vac: eac == null ? null : round2(l.planned - eac),
        scope: l.scope, ref: l.ref, label, note: l.note ?? null,
        planned: l.planned, actual, paid, open: Math.round((actual - paid) * 100) / 100,
        variance: Math.round((l.planned - actual) * 100) / 100,
        used_pct: l.planned > 0 ? Math.round((actual / l.planned) * 1000) / 10 : null,
        invoices: a.count, invoiced, advances,
        over: actual > l.planned,
      };
    });
    const sum = (s: 'site' | 'party', k: 'planned' | 'actual' | 'paid') => Math.round(lines.filter((l) => l.scope === s).reduce((t, l) => t + l[k], 0) * 100) / 100;
    return {
      available: true, currency, advances_included: advancesIncluded, lines,
      totals: {
        site: { planned: sum('site', 'planned'), actual: sum('site', 'actual'), paid: sum('site', 'paid') },
        party: { planned: sum('party', 'planned'), actual: sum('party', 'actual'), paid: sum('party', 'paid') },
      },
    };
  }
}
