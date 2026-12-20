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
  contract_ref: z.string().uuid().optional(),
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

/**
 * Central Financial Hub (PMO), database contract 12323_pmo_financial_hub.sql, literally:
 *   pmo_hub_allocation_create(funding_source_id, project_id, currency, allocated_amount, reason)
 *   pmo_hub_allocation_update(id, allocated_amount, status, reason)
 *   pmo_hub_disburse(allocation, amount, currency, advance_ref, invoice_ref, reason)
 *   pmo_hub_report_json()  -> { is_advisor, can_disburse, can_edit, projects[], totals[], sources[], allocations[] }
 *   pmo_hub_advisor_json() -> { role, is_advisor, can_assign, advisors[] }
 *   pmo_hub_advisor_assign(user_id, all_regions, region_ids, all_modules, module_keys, reason, project_ids)
 * The doors own every rule atomically: allocations are set by the Financial Advisor or an
 * admin, only an active FIN_ADVISOR assignment gives money out (admins included in
 * the refusal), an allocation's currency is its funding source's currency, one active
 * allocation per (funding source, project, currency), and giving never passes the
 * allocation cap or the funding source balance. No client-supplied limit or balance is
 * accepted here. Every write is strict (unknown keys refused) with a mandatory reason.
 * Read and write scope is fail closed at the doors: an admin reads the whole centre,
 * an advisor only the projects the enforced assignment authorizes (region scope
 * intersected with the explicitly named project_ids when any are named), and anyone
 * else reads flags with empty rows. An assignment made through the generic identity
 * door alone (project_scope_enforced false) grants no hub right.
 */
const hubAllocationCreateSchema = z.object({
  reason,
  funding_source_id: z.string().uuid(),
  project_id: z.string().uuid(),
  currency,
  allocated_amount: z.number().gt(0).max(1_000_000_000_000),
}).strict();
/**
 * `allocated_amount` and `status` are nullable: null (or absent) keeps the current value.
 * The database door itself takes concrete values, so the service resolves a null from the
 * current allocation row before calling it; at least one of the two must be named.
 */
const hubAllocationUpdateSchema = z.object({
  reason,
  allocated_amount: z.number().gt(0).max(1_000_000_000_000).nullable().optional(),
  status: z.enum(['active', 'closed']).nullable().optional(),
}).strict().refine(
  (b) => b.allocated_amount !== undefined || b.status !== undefined,
  { message: 'At least one of allocated_amount or status must be given (null keeps the current value).' },
);
const hubDisburseSchema = z.object({
  reason,
  amount: z.number().gt(0).max(1_000_000_000_000),
  currency,
  advance_ref: z.string().uuid().nullable().optional(),
  invoice_ref: z.string().uuid().nullable().optional(),
}).strict();
/** Assigning the FIN_ADVISOR position; the scope is named explicitly, never defaulted. */
const hubAdvisorAssignSchema = z.object({
  reason,
  user_id: z.string().uuid(),
  all_regions: z.boolean(),
  region_ids: z.array(z.number().int()).default([]),
  all_modules: z.boolean(),
  module_keys: z.array(z.string().trim().min(1).max(100)).default([]),
  /** Authorized projects named one by one; empty means the region scope names them. */
  project_ids: z.array(z.string().uuid()).max(500).default([]),
}).strict();

export interface PmoHubAllocation {
  id: string;
  funding_source_id: string;
  funding_source_name: string;
  project_id: string;
  currency: string;
  allocated_amount: number;
  given: number;
  remaining: number;
  disbursements: number;
  status: 'active' | 'closed';
  reason: string;
  created_by: string | null;
  created_at: string;
  updated_by: string | null;
  updated_at: string;
}

export interface PmoHubDisbursement {
  id: string;
  allocation_id: string;
  funding_source_id: string;
  project_id: string;
  amount: number;
  currency: string;
  advance_ref: string | null;
  invoice_ref: string | null;
  given_by: string;
  allocation: PmoHubAllocation;
  /** Global source totals cover other projects: always null in the advisor's answer. */
  source_received: number | null;
  source_given: number | null;
  source_balance: number | null;
}

interface PmoHubProjectReport {
  project_id: string;
  currency: string;
  allocated: number;
  given: number;
  remaining: number;
  allocations: number;
  disbursements: number;
}

interface PmoHubCurrencyTotal {
  currency: string;
  allocated: number;
  given: number;
  remaining: number;
  projects: number;
  allocations: number;
  disbursements: number;
}

interface PmoHubSourceReport {
  id: string;
  name: string;
  currency: string;
  status: string;
  /** Null for a non-admin reader: a global figure, admin-only in the centre report. */
  committed_amount: number | null;
  /** Null when a received amount has no rate into the source currency (rates_missing), and for a non-admin reader. */
  received: number | null;
  allocated: number;
  given: number;
  balance: number | null;
  rates_missing: boolean;
}

export interface PmoHubReport {
  is_advisor: boolean;
  can_disburse: boolean;
  can_edit: boolean;
  projects: PmoHubProjectReport[];
  totals: PmoHubCurrencyTotal[];
  sources: PmoHubSourceReport[];
  allocations: PmoHubAllocation[];
}

interface PmoHubAdvisorAssignment {
  assignment_id: string;
  user_id: string;
  valid_from: string;
  valid_to: string | null;
  active: boolean;
}

export interface PmoHubAdvisor {
  role: { id: string; code: string; name_en: string; name_ar: string; is_active: boolean } | null;
  is_advisor: boolean;
  can_assign: boolean;
  advisors: PmoHubAdvisorAssignment[];
}

export interface PmoHubAdvisorAssignResult {
  assignment_id: string;
  user_id: string;
  role_id: string;
  role_code: string;
  project_scope_enforced: boolean;
  project_ids: string[];
  advisors: PmoHubAdvisor;
}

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
 * reconciliation on top of the Finance hub (0406) and the budgets (0673). The funding list is scoped like
 * the centre report (12323 `pmo_hub_funding_json`): an admin reads every source with its global totals, an
 * advisor only the sources allocated to authorized projects with the global totals null, anyone else an
 * empty list. Reads of rates and cost classes are open to every signed-in user; the ledger and the
 * reconciliation follow the caller's regions of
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

  /** The funding list, scoped at the 12323 door: global source totals are admin-only, never a side door around the centre report's nulls. */
  async funding() {
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT pmo_hub_funding_json() AS j`);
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

  // ---------------------------------------------------------------------------
  // Central Financial Hub: report, allocations, disbursement, advisor.
  // Database contract (12323): see the schemas above. The doors own the advisor/admin
  // rules, the allocation cap and the source balance, atomically; no admin gate is
  // duplicated here, because an advisor who is not an admin must still allocate and
  // disburse, and an admin who is not the advisor must still be refused disbursement.
  // ---------------------------------------------------------------------------

  /** The hub in one scoped read: caller rights, then rows, totals, sources and allocations for the projects the caller is authorized for (all for an admin, none for a plain signed-in user). */
  async hubReport(): Promise<PmoHubReport> {
    const r = await this.db.tx.$queryRaw<{ j: PmoHubReport }[]>(Prisma.sql`SELECT pmo_hub_report_json() AS j`);
    return r[0]!.j;
  }

  /** Set an allocation cap for one project against one funding source (advisor or admin, at the door). */
  async createHubAllocation(raw: unknown): Promise<PmoHubAllocation> {
    const b = parse(hubAllocationCreateSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: PmoHubAllocation }[]>(Prisma.sql`
      SELECT pmo_hub_allocation_create(${b.funding_source_id}::uuid, ${b.project_id}::uuid, ${b.currency}::text,
        ${b.allocated_amount}::numeric, ${b.reason}::text) AS j`);
    return r[0]!.j;
  }

  /**
   * Change an allocation cap and/or close or reopen it. A null `allocated_amount` or
   * `status` keeps the current value, resolved from the allocation row before the door
   * is called with concrete values; the door refuses a cap below what was already given.
   */
  async updateHubAllocation(id: string, raw: unknown): Promise<PmoHubAllocation> {
    const b = parse(hubAllocationUpdateSchema, raw);
    let allocated = b.allocated_amount ?? null;
    let status = b.status ?? null;
    if (allocated === null || status === null) {
      const cur = await this.db.tx.$queryRaw<{ j: PmoHubAllocation }[]>(Prisma.sql`
        SELECT pmo_hub_allocation_row(${id}::uuid) AS j`);
      allocated ??= Number(cur[0]!.j.allocated_amount);
      status ??= cur[0]!.j.status;
    }
    const r = await this.db.tx.$queryRaw<{ j: PmoHubAllocation }[]>(Prisma.sql`
      SELECT pmo_hub_allocation_update(${id}::uuid, ${allocated}::numeric, ${status}::text, ${b.reason}::text) AS j`);
    return r[0]!.j;
  }

  /**
   * Give expense money out of an allocation, optionally tied to an advance and/or an
   * invoice register entity. FIN_ADVISOR only at the door, admins included in the
   * refusal; the door also enforces the allocation cap and the source balance.
   */
  async disburseHubAllocation(id: string, raw: unknown): Promise<PmoHubDisbursement> {
    const b = parse(hubDisburseSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: PmoHubDisbursement }[]>(Prisma.sql`
      SELECT pmo_hub_disburse(${id}::uuid, ${b.amount}::numeric, ${b.currency}::text,
        ${b.advance_ref ?? null}::uuid, ${b.invoice_ref ?? null}::uuid, ${b.reason}::text) AS j`);
    return r[0]!.j;
  }

  /** The FIN_ADVISOR position, who holds it, and whether the caller is / may assign it. */
  async hubAdvisor(): Promise<PmoHubAdvisor> {
    const r = await this.db.tx.$queryRaw<{ j: PmoHubAdvisor }[]>(Prisma.sql`SELECT pmo_hub_advisor_json() AS j`);
    return r[0]!.j;
  }

  /** Assign the FIN_ADVISOR position with an explicitly named scope (admin only, at the door). */
  async assignHubAdvisor(raw: unknown): Promise<PmoHubAdvisorAssignResult> {
    const b = parse(hubAdvisorAssignSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: PmoHubAdvisorAssignResult }[]>(Prisma.sql`
      SELECT pmo_hub_advisor_assign(${b.user_id}::uuid, ${b.all_regions}::boolean,
        (SELECT coalesce(array_agg(x::integer), ARRAY[]::integer[])
           FROM jsonb_array_elements_text(${JSON.stringify(b.region_ids)}::jsonb) AS x),
        ${b.all_modules}::boolean,
        (SELECT coalesce(array_agg(x), ARRAY[]::text[])
           FROM jsonb_array_elements_text(${JSON.stringify(b.module_keys)}::jsonb) AS x),
        ${b.reason}::text,
        (SELECT coalesce(array_agg(x::uuid), ARRAY[]::uuid[])
           FROM jsonb_array_elements_text(${JSON.stringify(b.project_ids)}::jsonb) AS x)) AS j`);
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
