import { Injectable } from '@nestjs/common';
import { accrualAmount, DEFAULT_MODE, disposalGainLoss, monthlyDepreciation, netBookValue } from './fixed-assets';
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
    // Earned Value (0.15.594): the progress of a site is the share of its milestone-counting tasks that are approved (the rule of the site map).
    const progress = sites.length
      ? await this.db.tx.$queryRaw<{ site_id: string; total: bigint; done: bigint }[]>(Prisma.sql`
          SELECT t.site_id::text AS site_id,
                 count(*) FILTER (WHERE td.counts_toward_milestone AND NOT t.is_na AND t.state NOT IN ('na', 'skipped')) AS total,
                 count(*) FILTER (WHERE td.counts_toward_milestone AND t.state = 'approved') AS done
          FROM task_instances t JOIN task_definitions td ON td.id = t.task_def_id
          WHERE t.site_id = ANY(${sites}::uuid[]) GROUP BY t.site_id`)
      : [];
    // Cost class per budget line (0.15.9613, migration 9613): CapEx or OpEx from pmo_budget_cost_class; a line
    // with no row is unclassified. The class never changes the planned or actual figures.
    const clsJson = await this.db.tx.$queryRaw<{ j: { classes: { scope: string; ref: string; cost_class: string }[] } }[]>(Prisma.sql`SELECT pmo07_cost_classes_json() AS j`);
    const classes = clsJson[0]!.j.classes;
    const classOf = (scope: string, ref: string) => classes.find((c) => c.scope === scope && c.ref.toLowerCase() === ref.toLowerCase())?.cost_class ?? null;
    const round2 = (n: number) => Math.round(n * 100) / 100;
    const lines = cfg.budgets.lines.map((l) => {
      const a = (l.scope === 'site' ? bySite : byParty).get(l.ref.toLowerCase()) ?? { actual: 0, paid: 0, count: 0 };
      const label = l.scope === 'site'
        ? (() => { const s = siteNames.find((x) => x.id === l.ref.toLowerCase()); return s ? `${s.code} ${s.name}` : l.ref; })()
        : (partyNames.find((x) => x.id === l.ref.toLowerCase())?.name ?? l.ref);
      const actual = Math.round(a.actual * 100) / 100;
      const paid = Math.round(a.paid * 100) / 100;
      const pr = l.scope === 'site' ? progress.find((x) => x.site_id === l.ref.toLowerCase()) : undefined;
      const progress_pct = pr && Number(pr.total) > 0 ? Math.round((Number(pr.done) * 1000) / Number(pr.total)) / 10 : null;
      const ev = progress_pct == null ? null : round2((l.planned * progress_pct) / 100);
      const cpi = ev == null || actual <= 0 ? null : Math.round((ev / actual) * 100) / 100;
      const eac = cpi == null || cpi <= 0 ? null : round2(l.planned / cpi);
      return {
        progress_pct, ev, cpi, eac, vac: eac == null ? null : round2(l.planned - eac),
        cost_class: classOf(l.scope, l.ref),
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
    return {
      available: true, currency, lines,
      totals: {
        site: { planned: sum('site', 'planned'), actual: sum('site', 'actual'), paid: sum('site', 'paid') },
        party: { planned: sum('party', 'planned'), actual: sum('party', 'actual'), paid: sum('party', 'paid') },
      },
      cost_class_totals: { capex: classSum('capex'), opex: classSum('opex'), unclassified: classSum(null) },
    };
  }

  // FEAT-18 fixed assets (erp_feed default, or system book of record).
  // V14-02: finance permission here and at the door; the database
  // doors enforce the same permission with site/project scope.
  // Q23 (engines guard, reuse an existing door): every FEAT-18 write is
  // one unified action on the existing ledger door
  // (POST pmo-finance/ledger/entries) discriminated by
  // fixed_assets_action; the read is ?view=fixed-assets on
  // GET finance-hub/budget. No new controller route, no baseline raise.
  // The permission of each action is exactly the one its former
  // dedicated door required, checked here and again in the action.
  async fixedAssetsAction(raw: unknown) {
    const b = parse(z.object({
      fixed_assets_action: z.enum(['book_save', 'asset_class_save',
        'capitalise', 'depreciation_run', 'depreciation_run_post',
        'dispose', 'accrual_propose', 'accrual_transition',
        'period_close']),
      id: z.string().uuid().optional(),
      code: z.string().regex(/^\d{4}-\d{2}$/).optional(),
    }).passthrough(), raw);
    const { fixed_assets_action: action, id, code, ...payload } = b;
    const needId = () => parse(z.string().uuid(), id);
    switch (action) {
      case 'book_save':
        await this.access.requireRegions('finance', 'edit');
        return this.faBookSave(payload);
      case 'asset_class_save':
        await this.access.requireRegions('finance', 'edit');
        return this.assetClassSave(payload);
      case 'capitalise':
        await this.access.requireRegions('finance', 'edit');
        return this.faCapitalise(payload);
      case 'depreciation_run':
        await this.access.requireRegions('finance', 'edit');
        return this.faDepreciationRun(payload);
      case 'depreciation_run_post':
        await this.access.requireRegions('finance', 'approve');
        return this.faRunPost(needId(), payload);
      case 'dispose':
        await this.access.requireRegions('finance', 'edit');
        return this.faDispose(needId(), payload);
      case 'accrual_propose':
        await this.access.requireRegions('finance', 'edit');
        return this.accrualPropose(payload);
      case 'accrual_transition':
        await this.access.requireRegions('finance', 'approve');
        return this.accrualTransition(needId(), payload);
      case 'period_close':
        await this.access.requireRegions('finance', 'administer');
        return this.faPeriodClose(
          parse(z.string().regex(/^\d{4}-\d{2}$/), code), payload);
    }
  }
  async fixedAssets() {
    await this.access.requireRegions('finance', 'view');
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(
      Prisma.sql`SELECT public.fixed_assets_json() AS j`);
    const j = r[0]!.j as { mode?: string;
      classes?: { id: string; life_months: number; salvage_pct: number; method: string }[];
      capitalisations?: { asset_class_id: string | null; cost: number;
        accumulated_depreciation: number }[] };
    const byClass = new Map((j.classes ?? []).map((c) => [c.id, c]));
    const capitalisations = (j.capitalisations ?? []).map((c) => {
      const cls = c.asset_class_id ? byClass.get(c.asset_class_id) : undefined;
      return { ...c,
        net_book_value_check: netBookValue(Number(c.cost), Number(c.accumulated_depreciation)),
        monthly_depreciation: cls ? monthlyDepreciation(Number(c.cost), cls.life_months,
          Number(cls.salvage_pct), cls.method, Number(c.accumulated_depreciation)) : null };
    });
    return { ...j, mode: j.mode ?? DEFAULT_MODE, capitalisations };
  }
  async faBookSave(raw: unknown) {
    await this.access.requireRegions('finance', 'edit');
    const b = parse(z.object({ reason: z.string().trim().min(3).max(1000),
      code: z.string().trim().min(1).max(60), name_en: z.string().trim().min(1).max(200),
      name_ar: z.string().max(200).optional(),
      method: z.enum(['straight_line', 'declining_balance']).default('straight_line'),
      currency: z.string().regex(/^[A-Z]{3}$/).optional() }).strict(), raw);
    const { reason, ...p } = b;
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(
      Prisma.sql`SELECT public.fa_book_save(${JSON.stringify(p)}::jsonb, ${reason}::text) AS j`);
    return r[0]!.j;
  }
  async assetClassSave(raw: unknown) {
    await this.access.requireRegions('finance', 'edit');
    const b = parse(z.object({ reason: z.string().trim().min(3).max(1000),
      code: z.string().trim().min(1).max(60), name_en: z.string().trim().min(1).max(200),
      name_ar: z.string().max(200).optional(),
      life_months: z.number().int().positive().max(1200),
      method: z.enum(['straight_line', 'declining_balance']).default('straight_line'),
      salvage_pct: z.number().min(0).max(100).default(0),
      gl_account: z.string().max(60).optional(),
      accumulated_gl_account: z.string().max(60).optional(),
      expense_gl_account: z.string().max(60).optional() }).strict(), raw);
    const { reason, ...p } = b;
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(
      Prisma.sql`SELECT public.asset_class_save(${JSON.stringify(p)}::jsonb, ${reason}::text) AS j`);
    return r[0]!.j;
  }
  async faCapitalise(raw: unknown) {
    await this.access.requireRegions('finance', 'edit');
    const b = parse(z.object({ reason: z.string().trim().min(3).max(1000),
      asset_id: z.string().uuid(), book_code: z.string().max(60).optional(),
      asset_class_id: z.string().uuid().optional(),
      capitalised_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      cost: z.number().positive().optional(),
      currency: z.string().regex(/^[A-Z]{3}$/).optional(),
      source_lines: z.array(z.object({ amount: z.number() }).passthrough()).max(500).optional(),
      project_id: z.string().uuid().optional(), intervention_id: z.string().uuid().optional(),
      site_id: z.string().uuid().optional(),
      trigger_kind: z.enum(['on_air', 'pac', 'manual']).default('manual'),
      status: z.enum(['wip', 'capitalised']).default('capitalised') }).strict(), raw);
    const { reason, ...p } = b;
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(
      Prisma.sql`SELECT public.fa_capitalise(${JSON.stringify(p)}::jsonb, ${reason}::text) AS j`);
    return r[0]!.j;
  }
  async faDepreciationRun(raw: unknown) {
    await this.access.requireRegions('finance', 'edit');
    const b = parse(z.object({ reason: z.string().trim().min(3).max(1000),
      period_code: z.string().regex(/^\d{4}-\d{2}$/) }).strict(), raw);
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(
      Prisma.sql`SELECT public.fa_depreciation_run(${b.period_code}::text, ${b.reason}::text) AS j`);
    return r[0]!.j;
  }
  async faRunPost(id: string, raw: unknown) {
    await this.access.requireRegions('finance', 'approve');
    const b = parse(z.object({ status: z.literal('posted'),
      reason: z.string().trim().min(3).max(1000) }).strict(), raw);
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(
      Prisma.sql`SELECT public.fa_run_post(${id}::uuid, ${b.reason}::text) AS j`);
    return r[0]!.j;
  }
  async faDispose(id: string, raw: unknown) {
    await this.access.requireRegions('finance', 'edit');
    const b = parse(z.object({ status: z.literal('disposed'),
      reason: z.string().trim().min(3).max(1000),
      proceeds: z.number().min(0) }).strict(), raw);
    const r = await this.db.tx.$queryRaw<{ j: { cost: number;
      accumulated_depreciation: number } }[]>(
      Prisma.sql`SELECT public.fa_dispose(${id}::uuid, ${b.proceeds}::numeric, ${b.reason}::text) AS j`);
    const gainLoss = disposalGainLoss(Number(r[0]!.j.cost),
      Number(r[0]!.j.accumulated_depreciation), b.proceeds);
    return { ...(r[0]!.j as Record<string, unknown>), disposal_gain_loss_check: gainLoss };
  }
  async accrualPropose(raw: unknown) {
    await this.access.requireRegions('finance', 'edit');
    const b = parse(z.object({ reason: z.string().trim().min(3).max(1000),
      period_code: z.string().regex(/^\d{4}-\d{2}$/),
      procurement_id: z.string().uuid().optional(), project_id: z.string().uuid().optional(),
      site_id: z.string().uuid().optional(), basis: z.string().trim().min(3).max(500),
      amount: z.number().optional(), accepted_work: z.number().min(0).optional(),
      invoiced: z.number().min(0).optional(),
      currency: z.string().regex(/^[A-Z]{3}$/).optional() }).strict(), raw);
    const { reason, ...p } = b;
    if (p.amount === undefined && p.accepted_work !== undefined && p.invoiced !== undefined) {
      p.amount = accrualAmount(p.accepted_work, p.invoiced);
    }
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(
      Prisma.sql`SELECT public.fin_accrual_propose(${JSON.stringify(p)}::jsonb, ${reason}::text) AS j`);
    return r[0]!.j;
  }
  async accrualTransition(id: string, raw: unknown) {
    await this.access.requireRegions('finance', 'approve');
    const b = parse(z.object({ action: z.enum(['approve', 'reverse']),
      reason: z.string().trim().min(3).max(1000) }).strict(), raw);
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(
      Prisma.sql`SELECT public.fin_accrual_transition(${id}::uuid, ${b.action}::text, ${b.reason}::text) AS j`);
    return r[0]!.j;
  }
  async faPeriodClose(code: string, raw: unknown) {
    await this.access.requireRegions('finance', 'administer');
    const periodCode = parse(z.string().regex(/^\d{4}-\d{2}$/), code);
    const b = parse(z.object({ status: z.literal('closed'),
      reason: z.string().trim().min(3).max(1000) }).strict(), raw);
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(
      Prisma.sql`SELECT public.fa_period_close(${periodCode}::text, ${b.reason}::text) AS j`);
    return r[0]!.j;
  }

}
