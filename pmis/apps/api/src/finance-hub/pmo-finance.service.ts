import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

const currency = z.string().regex(/^[A-Z]{3}$/);
const reason = z.string().trim().min(3).max(1000);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const settingsSchema = z.object({
  reason,
  base_currency: currency,
  match_tolerance_pct: z.number().min(0).max(100),
  require_invoice_match: z.boolean(),
}).strict();
const fundingCreateSchema = z.object({
  reason,
  name: z.string().trim().min(1).max(200),
  funder_party_id: z.string().uuid().nullable().optional(),
  site_id: z.string().uuid().nullable().optional(),
  contract_ref: z.string().trim().max(200).optional(),
  currency,
  committed_amount: z.number().min(0).max(1_000_000_000_000),
  notes: z.string().trim().max(2000).optional(),
}).strict();
const fundingUpdateSchema = z.object({
  reason,
  status: z.enum(['active', 'closed']),
  notes: z.string().trim().max(2000).nullable().optional(),
}).strict();
const disbursementSchema = z.object({
  reason,
  amount: z.number().gt(0).max(1_000_000_000_000),
  currency,
  received_date: date,
  note: z.string().trim().max(1000).optional(),
}).strict();
const fxRateSchema = z.object({
  reason,
  from_currency: currency,
  to_currency: currency,
  rate: z.number().gt(0).max(1_000_000),
  effective_date: date,
  source: z.string().trim().max(200).optional(),
}).strict();
const costClassSchema = z.object({
  reason,
  scope: z.enum(['site', 'party']),
  ref: z.string().uuid(),
  cost_class: z.enum(['capex', 'opex']),
}).strict();
const ledgerEntrySchema = z.object({
  reason,
  source: z.enum(['invoice', 'advance', 'manual']),
  entry_ref: z.string().trim().min(1).max(200),
  entry_date: date,
  amount: z.number().min(-1_000_000_000_000).max(1_000_000_000_000).refine((n) => n !== 0),
  currency,
  description: z.string().trim().max(1000).optional(),
}).strict();
const ledgerMatchSchema = z.object({
  reason,
  invoice_entity_id: z.string().uuid(),
  amount: z.number().min(-1_000_000_000_000).max(1_000_000_000_000).refine((n) => n !== 0),
  note: z.string().trim().max(1000).optional(),
}).strict();
const unmatchSchema = z.object({ reason }).strict();

export interface PmoFinanceSettings {
  base_currency: string;
  match_tolerance_pct: number;
  require_invoice_match: boolean;
  /** The PMO type, read from the PMO-13 setting `pmo.type` for display only; the finance setting never writes it. */
  pmo_type: string;
  updated_at: string | null;
  updated_by: string | null;
  version: number;
  can_edit: boolean;
}

/**
 * PMO finance (0.15.9613, migration 9613): external funding, multi-currency, CapEx/OpEx and ledger
 * reconciliation on top of the Finance hub (0406) and the budgets (0673). Reads of funding, rates and cost
 * classes are open to every signed-in user; the ledger and the reconciliation follow the caller's regions of
 * the Invoices register (`available: false` when the caller reads no region); every write needs System Admin
 * or an all-regions delegate of `settings` edit, a reason, and is audited. The PMO type is the PMO-13
 * setting and is never written here: every finance feature stays available in every type.
 */
@Injectable()
export class PmoFinanceService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private async settingsJson(): Promise<PmoFinanceSettings> {
    const r = await this.db.tx.$queryRaw<{ j: PmoFinanceSettings }[]>(Prisma.sql`SELECT pmo07_finance_settings_json() AS j`);
    return r[0]!.j;
  }

  async getSettings() {
    return this.settingsJson();
  }

  async putSettings(ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const b = parse(settingsSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: PmoFinanceSettings }[]>(Prisma.sql`
      SELECT admin_set_pmo_finance(${JSON.stringify({ base_currency: b.base_currency, match_tolerance_pct: b.match_tolerance_pct, require_invoice_match: b.require_invoice_match })}::jsonb, ${b.reason}::text, ${version}::int) AS j`);
    return r[0]!.j;
  }

  async funding() {
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT pmo07_funding_json() AS j`);
    return r[0]!.j;
  }

  async createFunding(raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const b = parse(fundingCreateSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT pmo07_funding_create(${b.name}::text, ${b.funder_party_id ?? null}::uuid, ${b.site_id ?? null}::uuid,
        ${b.contract_ref ?? null}::text, ${b.currency}::text, ${b.committed_amount}::numeric,
        ${b.notes ?? null}::text, ${b.reason}::text) AS j`);
    return r[0]!.j;
  }

  async updateFunding(id: string, raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const b = parse(fundingUpdateSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT pmo07_funding_update(${id}::uuid, ${b.status}::text, ${b.notes ?? null}::text, ${b.reason}::text) AS j`);
    return r[0]!.j;
  }

  async addDisbursement(id: string, raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const b = parse(disbursementSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT pmo07_disbursement_add(${id}::uuid, ${b.amount}::numeric, ${b.currency}::text,
        ${b.received_date}::date, ${b.note ?? null}::text, ${b.reason}::text) AS j`);
    return r[0]!.j;
  }

  async fxRates() {
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT pmo07_fx_rates_json() AS j`);
    return r[0]!.j;
  }

  async upsertFxRate(raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const b = parse(fxRateSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT pmo07_fx_rate_upsert(${b.from_currency}::text, ${b.to_currency}::text, ${b.rate}::numeric,
        ${b.effective_date}::date, ${b.source ?? null}::text, ${b.reason}::text) AS j`);
    return r[0]!.j;
  }

  async costClasses() {
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT pmo07_cost_classes_json() AS j`);
    return r[0]!.j;
  }

  async setCostClass(raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const b = parse(costClassSchema, raw);
    await this.db.tx.$queryRaw(Prisma.sql`
      SELECT pmo07_cost_class_set(${b.scope}::text, ${b.ref}::uuid, ${b.cost_class}::text, ${b.reason}::text)`);
    const all = await this.costClasses() as { classes: { scope: string; ref: string; cost_class: string }[] };
    return all.classes.find((c) => c.scope === b.scope && c.ref.toLowerCase() === b.ref.toLowerCase()) ?? null;
  }

  /** The ledger follows the caller's Invoices regions; `available: false` when the caller reads no region. */
  async ledger(status: string | undefined) {
    const st = parse(z.enum(['matched', 'partial', 'unmatched']).optional(), status);
    const regs = await this.access.regions('invoices', 'view');
    const s = await this.settingsJson();
    if (regs !== null && regs.length === 0) {
      return { available: false, base_currency: s.base_currency, match_tolerance_pct: s.match_tolerance_pct, require_invoice_match: s.require_invoice_match, can_edit: false, count: 0, entries: [] };
    }
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT pmo07_ledger_json(${st ?? null}::text) AS j`);
    return { available: true, ...(r[0]!.j as object) };
  }

  async addLedgerEntry(raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const b = parse(ledgerEntrySchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT pmo07_ledger_entry_add(${b.source}::text, ${b.entry_ref}::text, ${b.entry_date}::date,
        ${b.amount}::numeric, ${b.currency}::text, ${b.description ?? null}::text, ${b.reason}::text) AS j`);
    return r[0]!.j;
  }

  async matchLedger(entryId: string, raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const b = parse(ledgerMatchSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT pmo07_ledger_match(${entryId}::uuid, ${b.invoice_entity_id}::uuid, ${b.amount}::numeric,
        ${b.note ?? null}::text, ${b.reason}::text) AS j`);
    return r[0]!.j;
  }

  async unmatchLedger(matchId: string, raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const b = parse(unmatchSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT pmo07_ledger_unmatch(${matchId}::uuid, ${b.reason}::text) AS j`);
    return r[0]!.j;
  }

  /** Reconciliation as of a date (default today); `available: false` when the caller reads no Invoices region. */
  async reconciliation(asOf: string | undefined) {
    const d = parse(date.optional(), asOf);
    const regs = await this.access.regions('invoices', 'view');
    if (regs !== null && regs.length === 0) return { available: false, as_of: d ?? null, by_currency: [], totals: { entries: 0, matched: 0, partial: 0, unmatched: 0 }, unmatched_entries: [] };
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT pmo07_ledger_reconciliation(${d ?? null}::date) AS j`);
    return { available: true, ...(r[0]!.j as object) };
  }
}
