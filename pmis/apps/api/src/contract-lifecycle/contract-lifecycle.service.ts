import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { likePattern } from '../common/cursor';
import { checkIfMatch } from '../common/etag';
import { ProblemException } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { DbDoorService } from '../platform/db-door';
import { finalAccountBalance, isOverdue, ltifr, noticeDeadline, recoveryPct } from './construction-pack.rules';
import { bondFinalAccountErrors, deliveryCloseErrors, facSequenceErrors, omFacSettings } from '../finance-hub/om-fac-retention.rules';
import type { ContractListItem, ContractState } from './contract-lifecycle.types';
import { SITE_ESG_ASSET_LABELS, co2eKg, daysLeft, esgScore, nextMaintenance, warrantyExpiring } from './site-esg-asset.rules';

export type { ContractListItem };

const CONTRACT_STATES = ['draft', 'awarded', 'active', 'suspended', 'expired', 'renewal_pending', 'closed', 'terminated'] as const;
const constructionSettingsSchema = z.object({ settings: z.record(z.string(), z.unknown()), reason: z.string().trim().min(3).max(1000), version: z.number().int().nullable().optional() }).strict();
const constructionSaveSchema = z.object({ record: z.record(z.string(), z.unknown()), reason: z.string().trim().min(3).max(1000) }).strict();
// Site ESG / asset lifecycle (10948) shares the construction pack's settings/record door shape.
const siteEsgAssetSettingsSchema = constructionSettingsSchema;
const siteEsgAssetSaveSchema = constructionSaveSchema;

const AMENDMENT_TYPES = ['scope', 'value', 'time', 'parties', 'renewal', 'other'] as const;

const dateRe = /^\d{4}-\d{2}-\d{2}$/;
/** A real calendar date in YYYY-MM-DD form (2026-02-31 is a 422 here, never a database error). */
const dateStr = z.string().regex(dateRe, 'Use YYYY-MM-DD.').refine((v) => {
  const [y, m, d] = v.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d!));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m! - 1 && dt.getUTCDate() === d;
}, 'Use a real calendar date (YYYY-MM-DD).');
const refRe = /^[A-Za-z0-9][A-Za-z0-9\-/]{0,59}$/;
const money = z.number().finite().min(0).max(999999999999999);
const optDate = dateStr.optional();
const optUuid = uuidSchema.optional();

const createSchema = z.object({
  contract_ref: z.string().regex(refRe, 'Letters, digits, - and /, up to 60 characters.'),
  title_en: z.string().trim().min(1).max(200),
  title_ar: z.string().trim().min(1).max(200).optional(),
  project_label: z.string().trim().min(1).max(32).optional(),
  site_id: optUuid,
  contractor_record_id: optUuid,
  contract_value: money.optional(),
  currency: z.string().regex(/^[A-Z]{3}$/, 'A 3-letter currency code.').optional(),
  advance_amount: money.optional(),
  advance_record_id: optUuid,
  start_date: optDate,
  end_date: optDate,
  signed_date: optDate,
  award_date: optDate,
  renewal_due_date: optDate,
  auto_renewal: z.boolean().optional(),
  renewal_notice_days: z.number().int().min(1).max(365).optional(),
  renewal_terms: z.string().trim().min(1).max(2000).optional(),
  // 999726 (O&M 7/8): contract_role delivery/om/supply/other, CAPEX/OPEX
  // class, retention, FAC, bond, final account and the O&M handover link.
  contract_role: z.enum(['delivery', 'om', 'supply', 'other']).optional(),
  cost_class: z.enum(['capex', 'opex']).optional(),
  retention_pct: z.number().finite().min(0).max(100).optional(),
  fac_ref: z.string().trim().min(1).max(120).optional(),
  fac_date: optDate,
  bond_kind: z.enum(['performance', 'advance_payment', 'retention', 'other']).optional(),
  bond_amount: money.optional(),
  bond_expiry_date: optDate,
  bond_released_date: optDate,
  final_account_amount: money.optional(),
  final_account_date: optDate,
  om_contract_id: optUuid,
  origin_project_id: optUuid,
  om_recommendation_ref: z.string().trim().min(1).max(120).optional(),
  om_recommendation_date: optDate,
  delivery_financial_approved_at: z.string().datetime().optional(),
  delivery_financial_approved_by: optUuid,
  contractor_access_withdrawn_at: z.string().datetime().optional(),
  contractor_access_withdrawn_by: optUuid,
}).strict();

const updateSchema = z.object({
  title_en: z.string().trim().min(1).max(200).optional(),
  title_ar: z.string().trim().min(1).max(200).nullable().optional(),
  project_label: z.string().trim().min(1).max(32).nullable().optional(),
  site_id: uuidSchema.nullable().optional(),
  contractor_record_id: uuidSchema.nullable().optional(),
  contract_value: money.optional(),
  currency: z.string().regex(/^[A-Z]{3}$/, 'A 3-letter currency code.').optional(),
  advance_amount: money.optional(),
  advance_record_id: uuidSchema.nullable().optional(),
  start_date: dateStr.nullable().optional(),
  end_date: dateStr.nullable().optional(),
  signed_date: dateStr.nullable().optional(),
  award_date: dateStr.nullable().optional(),
  renewal_due_date: dateStr.nullable().optional(),
  auto_renewal: z.boolean().optional(),
  renewal_notice_days: z.number().int().min(1).max(365).nullable().optional(),
  renewal_terms: z.string().trim().min(1).max(2000).nullable().optional(),
  contract_role: z.enum(['delivery', 'om', 'supply', 'other']).optional(),
  cost_class: z.enum(['capex', 'opex']).nullable().optional(),
  retention_pct: z.number().finite().min(0).max(100).nullable().optional(),
  fac_ref: z.string().trim().min(1).max(120).nullable().optional(),
  fac_date: dateStr.nullable().optional(),
  bond_kind: z.enum(['performance', 'advance_payment', 'retention', 'other']).nullable().optional(),
  bond_amount: money.nullable().optional(),
  bond_expiry_date: dateStr.nullable().optional(),
  bond_released_date: dateStr.nullable().optional(),
  final_account_amount: money.nullable().optional(),
  final_account_date: dateStr.nullable().optional(),
  om_contract_id: uuidSchema.nullable().optional(),
  origin_project_id: uuidSchema.nullable().optional(),
  om_recommendation_ref: z.string().trim().min(1).max(120).nullable().optional(),
  om_recommendation_date: dateStr.nullable().optional(),
  delivery_financial_approved_at: z.string().datetime().nullable().optional(),
  delivery_financial_approved_by: uuidSchema.nullable().optional(),
  contractor_access_withdrawn_at: z.string().datetime().nullable().optional(),
  contractor_access_withdrawn_by: uuidSchema.nullable().optional(),
}).strict();

const transitionSchema = z.object({
  to_state: z.enum(CONTRACT_STATES),
  reason: z.string().trim().min(3).max(1000).optional(),
  closure_reason: z.string().trim().min(3).max(1000).optional(),
}).strict();

const amendmentSchema = z.object({
  amendment_type: z.enum(AMENDMENT_TYPES),
  title: z.string().trim().min(1).max(200),
  value_delta: z.number().finite().min(-999999999999999).max(999999999999999).optional(),
  new_end_date: optDate,
  effective_date: optDate,
  reason: z.string().trim().min(3).max(2000).optional(),
}).strict();

const amendmentUpdateSchema = z.object({
  amendment_type: z.enum(AMENDMENT_TYPES).optional(),
  title: z.string().trim().min(1).max(200).optional(),
  value_delta: z.number().finite().min(-999999999999999).max(999999999999999).optional(),
  new_end_date: dateStr.nullable().optional(),
  effective_date: dateStr.nullable().optional(),
  reason: z.string().trim().min(3).max(2000).nullable().optional(),
}).strict();

const renewalCompleteSchema = z.object({
  new_end_date: dateStr,
  value_delta: z.number().finite().min(-999999999999999).max(999999999999999).optional(),
  reason: z.string().trim().min(3).max(2000).optional(),
}).strict();

const reasonSchema = z.object({ reason: z.string().trim().min(3).max(2000).optional() }).strict();

export interface ContractLifecycleSettings {
  enabled: boolean;
  expiry_warn_days: number;
  renewal_warn_days: number;
  critical_days: number;
  default_currency: string;
  amendment_approval_levels: number;
  require_reason: boolean;
  pmo_type: string | null;
}

const SETTINGS_SEED: ContractLifecycleSettings = {
  enabled: true, expiry_warn_days: 30, renewal_warn_days: 45, critical_days: 14,
  default_currency: 'LYD', amendment_approval_levels: 1, require_reason: true, pmo_type: null,
};

interface ContractRow {
  id: string; contract_ref: string; title_en: string; title_ar: string | null; project_label: string | null;
  site_id: string | null; contractor_record_id: string | null; contract_value: number; currency: string;
  advance_amount: number; advance_record_id: string | null; start_date: string | null; end_date: string | null;
  signed_date: string | null; award_date: string | null; state: ContractState; version: number;
  current_amendment_no: number; renewal_due_date: string | null; auto_renewal: boolean;
  renewal_notice_days: number | null; renewal_terms: string | null; closed_at: string | null; closure_reason: string | null;
  created_at: string; updated_at: string;
  contract_role: string; cost_class: string | null; retention_pct: number | null;
  fac_ref: string | null; fac_date: string | null; bond_kind: string | null;
  bond_amount: number | null; bond_expiry_date: string | null; bond_released_date: string | null;
  final_account_amount: number | null; final_account_date: string | null; om_contract_id: string | null;
  origin_project_id: string | null; om_recommendation_ref: string | null;
  om_recommendation_date: string | null; delivery_financial_approved_at: string | null;
  delivery_financial_approved_by: string | null; contractor_access_withdrawn_at: string | null;
  contractor_access_withdrawn_by: string | null;
}

interface AmendmentRow {
  id: string; contract_id: string; amendment_no: number; amendment_type: string; title: string;
  value_delta: number; new_end_date: string | null; status: string; effective_date: string | null;
  reason: string | null; created_at: string; updated_at: string;
}

interface EventRow { id: string; event_type: string; actor_id: string | null; detail: unknown; created_at: string; }

const CONTRACT_COLS = Prisma.sql`c.id::text AS id, c.contract_ref, c.title_en, c.title_ar, c.project_label,
  c.site_id::text AS site_id, c.contractor_record_id::text AS contractor_record_id,
  c.contract_value::float8 AS contract_value, c.currency, c.advance_amount::float8 AS advance_amount,
  c.advance_record_id::text AS advance_record_id,
  c.start_date::text AS start_date, c.end_date::text AS end_date, c.signed_date::text AS signed_date,
  c.award_date::text AS award_date, c.state::text AS state, c.version, c.current_amendment_no,
  c.renewal_due_date::text AS renewal_due_date, c.auto_renewal, c.renewal_notice_days, c.renewal_terms,
  c.closed_at::text AS closed_at, c.closure_reason,
  c.created_at::text AS created_at, c.updated_at::text AS updated_at,
  c.contract_role, c.cost_class, c.retention_pct::float8 AS retention_pct,
  c.fac_ref, c.fac_date::text AS fac_date, c.bond_kind,
  c.bond_amount::float8 AS bond_amount, c.bond_expiry_date::text AS bond_expiry_date,
  c.bond_released_date::text AS bond_released_date,
  c.final_account_amount::float8 AS final_account_amount,
  c.final_account_date::text AS final_account_date, c.om_contract_id::text AS om_contract_id,
  c.origin_project_id::text AS origin_project_id, c.om_recommendation_ref,
  c.om_recommendation_date::text AS om_recommendation_date,
  c.delivery_financial_approved_at::text AS delivery_financial_approved_at,
  c.delivery_financial_approved_by::text AS delivery_financial_approved_by,
  c.contractor_access_withdrawn_at::text AS contractor_access_withdrawn_at,
  c.contractor_access_withdrawn_by::text AS contractor_access_withdrawn_by`;
const AMENDMENT_COLS = Prisma.sql`a.id::text AS id, a.contract_id::text AS contract_id, a.amendment_no,
  a.amendment_type, a.title, a.value_delta::float8 AS value_delta, a.new_end_date::text AS new_end_date,
  a.status, a.effective_date::text AS effective_date, a.reason,
  a.created_at::text AS created_at, a.updated_at::text AS updated_at`;
const EVENT_COLS = Prisma.sql`e.id::text AS id, e.event_type, e.actor_id::text AS actor_id, e.detail, e.created_at::text AS created_at`;

function invalid(detail: string, path: string, code = 'invalid'): never {
  throw new ProblemException(422, 'validation_failed', { detail, errors: [{ path, code, message: detail }] });
}

/**
 * PMO-12 (migration 9636): the contract lifecycle — draft -> award -> active -> amendments -> renewal -> closure.
 * The lifecycle itself is new tables; the contractor records, the sites and the finance advances it links to are read,
 * never rebuilt: a contractor is the latest version of a 'contractors' register record, a site is a sites row, an advance
 * is a 'financial_advances' register record whose open balance comes from fin_balance(). The PMO type is owned solely by #3865 (settings key pmo.type); this service only reads that key
 * (null until #3865 merges — never a local seed/enum/copy) and no code path gates on it.
 */
@Injectable()
export class ContractLifecycleService {
  constructor(private readonly door: DbDoorService, private readonly access: AccessService) {}

  /** contract_lifecycle section of ui.features + read-only PMO type from #3865's settings key. */
  async settings(): Promise<ContractLifecycleSettings> {
    const rows = await this.door.queryRows<{ cl: Record<string, unknown> | null; pmo_type: string | null }[]>(
      Prisma.sql`SELECT ui_features_json() -> 'sections' -> 'contract_lifecycle' AS cl,
        (SELECT value #>> '{}' FROM public.settings WHERE key = 'pmo.type') AS pmo_type`);
    const cl = rows[0]?.cl ?? {};
    const num = (v: unknown, min: number, max: number, fallback: number) =>
      typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : fallback;
    const type = typeof rows[0]?.pmo_type === 'string' && rows[0].pmo_type ? rows[0].pmo_type : null;
    return {
      enabled: cl.enabled !== false,
      expiry_warn_days: num(cl.expiry_warn_days, 1, 365, SETTINGS_SEED.expiry_warn_days),
      renewal_warn_days: num(cl.renewal_warn_days, 1, 365, SETTINGS_SEED.renewal_warn_days),
      critical_days: num(cl.critical_days, 0, 90, SETTINGS_SEED.critical_days),
      default_currency: typeof cl.default_currency === 'string' && /^[A-Z]{3}$/.test(cl.default_currency) ? cl.default_currency : SETTINGS_SEED.default_currency,
      amendment_approval_levels: num(cl.amendment_approval_levels, 1, 3, SETTINGS_SEED.amendment_approval_levels),
      require_reason: cl.require_reason !== false,
      pmo_type: type,
    };
  }

  private async requireGrant(auth: AuthContext, action: 'view' | 'create' | 'edit' | 'approve'): Promise<void> {
    if (action === 'view') {
      await this.access.requireModuleView(auth, 'contract_lifecycle');
      return;
    }
    if (!(await this.access.hasGrant(auth, 'contract_lifecycle', action))) {
      throw new ProblemException(403, 'action_forbidden', { detail: `You need ${action} on contract_lifecycle.` });
    }
  }

  /** The enabled setting gates the whole module: off means every lifecycle door answers 403 module_forbidden. */
  private assertEnabled(s: ContractLifecycleSettings): void {
    if (!s.enabled) {
      throw new ProblemException(403, 'module_forbidden', { detail: 'The contract lifecycle is disabled in Settings > Screens > Contract lifecycle.' });
    }
  }

  private async requireEnabled(): Promise<ContractLifecycleSettings> {
    const s = await this.settings();
    this.assertEnabled(s);
    return s;
  }

  /** A malformed id is a clean 422, never a database cast error. */
  private assertUuid(id: string, path = '/id'): void {
    if (!uuidSchema.safeParse(id).success) invalid('Use a UUID.', path, 'invalid_uuid');
  }

  /** Regions the caller holds for the module; null = every region, [] = none. */
  private async regions(): Promise<number[] | null> {
    return this.access.regions('contract_lifecycle', 'view');
  }

  private regionFilter(regs: number[] | null): Prisma.Sql {
    if (regs === null) return Prisma.sql`true`;
    return Prisma.sql`(c.site_id IS NULL OR s.region_id = ANY(${regs}::int[]))`;
  }

  private async registerRecordExists(registerKey: string, entityId: string): Promise<boolean> {
    const r = await this.door.queryRows<{ n: number }[]>(Prisma.sql`
      SELECT count(*)::int AS n FROM register_records WHERE register_key = ${registerKey} AND entity_id = ${entityId}::uuid`);
    return (r[0]?.n ?? 0) > 0;
  }

  private async resolveContractor(auth: AuthContext, recordId: string | null): Promise<{ record_id: string; name: string | null; team_name: string | null; contract_ref: string | null } | null> {
    if (!recordId) return null;
    if (!(await this.access.hasGrant(auth, 'contractors', 'view'))) return { record_id: recordId, name: null, team_name: null, contract_ref: null };
    const r = await this.door.queryRows<{ name: string | null; team_name: string | null; contract_ref: string | null }[]>(Prisma.sql`
      SELECT data ->> 'contractor_name' AS name, data ->> 'team_name' AS team_name, data ->> 'contract_ref' AS contract_ref
        FROM register_records WHERE register_key = 'contractors' AND entity_id = ${recordId}::uuid
       ORDER BY version_no DESC LIMIT 1`);
    if (!r[0]) return { record_id: recordId, name: null, team_name: null, contract_ref: null };
    return { record_id: recordId, name: r[0].name, team_name: r[0].team_name, contract_ref: r[0].contract_ref };
  }

  private async resolveSite(siteId: string | null): Promise<{ id: string; site_code: string; name: string; name_ar: string | null; region_id: number } | null> {
    if (!siteId) return null;
    const r = await this.door.queryRows<{ id: string; site_code: string; name: string; name_ar: string | null; region_id: number }[]>(Prisma.sql`
      SELECT id::text AS id, site_code, name, name_ar, region_id FROM sites WHERE id = ${siteId}::uuid`);
    return r[0] ?? null;
  }

  private async resolveAdvance(auth: AuthContext, recordId: string | null): Promise<{ record_id: string; open_balance: number | null } | null> {
    if (!recordId) return null;
    if (!(await this.access.hasGrant(auth, 'financial_advances', 'view'))) return { record_id: recordId, open_balance: null };
    // The open balance is the finance register's own number (fin_balance); when the caller cannot execute it the
    // contract still reads, with the balance hidden, instead of failing the whole detail.
    try {
      const r = await this.door.queryRows<{ balance: number | null }[]>(Prisma.sql`SELECT public.fin_balance(${recordId}::uuid)::float8 AS balance`);
      return { record_id: recordId, open_balance: r[0]?.balance ?? null };
    } catch {
      return { record_id: recordId, open_balance: null };
    }
  }

  private async loadContract(id: string): Promise<ContractRow> {
    this.assertUuid(id);
    const r = await this.door.queryRows<ContractRow[]>(Prisma.sql`SELECT ${CONTRACT_COLS} FROM pmo_contracts c WHERE c.id = ${id}::uuid`);
    if (!r[0]) throw new ProblemException(404, 'not_found', { detail: 'No contract with that id.' });
    return r[0];
  }

  private async checkSiteRegion(_auth: AuthContext, row: ContractRow): Promise<void> {
    await this.checkSiteRegionId(row.site_id);
  }

  /** The region of a site a contract is being written onto: a caller may not move a contract into a region they do not hold. */
  private async checkSiteRegionId(siteId: string | null): Promise<void> {
    if (!siteId) return;
    const regs = await this.regions();
    if (regs === null) return;
    const site = await this.resolveSite(siteId);
    if (!site || !regs.includes(site.region_id)) {
      throw new ProblemException(403, 'module_forbidden', { detail: 'You cannot use contract_lifecycle in that site region.' });
    }
  }

  private async insertEvent(contractId: string, eventType: string, actorId: string | null, detail: unknown): Promise<void> {
    await this.door.queryRows`INSERT INTO pmo_contract_events (contract_id, event_type, actor_id, detail)
      VALUES (${contractId}::uuid, ${eventType}, ${actorId}::uuid, ${JSON.stringify(detail ?? {})}::jsonb)`;
  }

  private async amendmentsOf(contractId: string): Promise<AmendmentRow[]> {
    return this.door.queryRows<AmendmentRow[]>(Prisma.sql`
      SELECT ${AMENDMENT_COLS} FROM pmo_contract_amendments a WHERE a.contract_id = ${contractId}::uuid ORDER BY a.amendment_no`);
  }

  private async eventsOf(contractId: string): Promise<EventRow[]> {
    return this.door.queryRows<EventRow[]>(Prisma.sql`
      SELECT ${EVENT_COLS} FROM pmo_contract_events e WHERE e.contract_id = ${contractId}::uuid ORDER BY e.created_at DESC, e.id DESC LIMIT 50`);
  }

  private async detail(auth: AuthContext, row: ContractRow): Promise<Record<string, unknown>> {
    const [contractor, site, advance, amendments, events, days] = await Promise.all([
      this.resolveContractor(auth, row.contractor_record_id),
      this.resolveSite(row.site_id),
      this.resolveAdvance(auth, row.advance_record_id),
      this.amendmentsOf(row.id),
      this.eventsOf(row.id),
      this.door.queryRows<{ e: number | null; r: number | null }[]>(Prisma.sql`
        SELECT (end_date - CURRENT_DATE)::int AS e, (renewal_due_date - CURRENT_DATE)::int AS r FROM pmo_contracts WHERE id = ${row.id}::uuid`),
    ]);
    return {
      ...row,
      contractor, site, advance, amendments, events,
      days_to_expiry: days[0]?.e ?? null, days_to_renewal: days[0]?.r ?? null,
    };
  }

  async list(auth: AuthContext, q: { state?: string; site_id?: string; contractor_record_id?: string; search?: string; expiring?: boolean; limit?: number; offset?: number }): Promise<{ items: ContractListItem[]; total: number }> {
    await this.requireGrant(auth, 'view');
    const s = await this.settings();
    this.assertEnabled(s);
    if (q.site_id) this.assertUuid(q.site_id, '/site_id');
    if (q.contractor_record_id) this.assertUuid(q.contractor_record_id, '/contractor_record_id');
    if (q.limit !== undefined && (!Number.isInteger(q.limit) || q.limit < 1)) invalid('The limit is a whole number of 1 or more.', '/limit');
    if (q.offset !== undefined && (!Number.isInteger(q.offset) || q.offset < 0)) invalid('The offset is a whole number of 0 or more.', '/offset');
    const regs = await this.regions();
    if (regs !== null && regs.length === 0) return { items: [], total: 0 };
    const limit = Math.min(q.limit ?? 50, 200);
    const offset = q.offset ?? 0;
    const conds: Prisma.Sql[] = [this.regionFilter(regs)];
    if (q.state) {
      if (!CONTRACT_STATES.includes(q.state as ContractState)) invalid(`Unknown state ${q.state}.`, '/state', 'invalid_enum_value');
      conds.push(Prisma.sql`c.state = ${q.state}::pmo_contract_state`);
    }
    if (q.site_id) conds.push(Prisma.sql`c.site_id = ${q.site_id}::uuid`);
    if (q.contractor_record_id) conds.push(Prisma.sql`c.contractor_record_id = ${q.contractor_record_id}::uuid`);
    if (q.search) conds.push(Prisma.sql`(c.contract_ref ILIKE ${likePattern(q.search)} OR c.title_en ILIKE ${likePattern(q.search)})`);
    if (q.expiring) conds.push(Prisma.sql`c.state IN ('awarded', 'active', 'suspended', 'renewal_pending') AND c.end_date IS NOT NULL AND (c.end_date - CURRENT_DATE) <= ${s.expiry_warn_days}`);
    const where = Prisma.join(conds, ' AND ');
    const total = await this.door.queryRows<{ n: number }[]>(Prisma.sql`
      SELECT count(*)::int AS n FROM pmo_contracts c LEFT JOIN sites s ON s.id = c.site_id WHERE ${where}`);
    const rows = await this.door.queryRows<ContractListItem[]>(Prisma.sql`
      SELECT c.id::text AS id, c.contract_ref, c.title_en, c.title_ar, c.project_label,
             c.site_id::text AS site_id, s.site_code, s.name AS site_name,
             c.contractor_record_id::text AS contractor_record_id,
             ${await this.access.hasGrant(auth, 'contractors', 'view')
               ? Prisma.sql`(SELECT data ->> 'contractor_name' FROM register_records
               WHERE register_key = 'contractors' AND entity_id = c.contractor_record_id ORDER BY version_no DESC LIMIT 1)`
               : Prisma.sql`NULL::text`} AS contractor_name,
             c.contract_value::float8 AS contract_value, c.currency, c.advance_amount::float8 AS advance_amount,
             c.start_date::text AS start_date, c.end_date::text AS end_date, c.state::text AS state, c.version,
             c.current_amendment_no, c.renewal_due_date::text AS renewal_due_date, c.auto_renewal,
             (c.end_date - CURRENT_DATE)::int AS days_to_expiry,
             (c.renewal_due_date - CURRENT_DATE)::int AS days_to_renewal,
             c.created_at::text AS created_at, c.updated_at::text AS updated_at,
             c.contract_role, c.cost_class, c.retention_pct::float8 AS retention_pct,
             c.fac_ref, c.fac_date::text AS fac_date, c.bond_kind,
             c.bond_amount::float8 AS bond_amount, c.bond_expiry_date::text AS bond_expiry_date,
             c.bond_released_date::text AS bond_released_date,
             c.final_account_amount::float8 AS final_account_amount,
             c.final_account_date::text AS final_account_date, c.om_contract_id::text AS om_contract_id,
  c.origin_project_id::text AS origin_project_id, c.om_recommendation_ref,
  c.om_recommendation_date::text AS om_recommendation_date,
  c.delivery_financial_approved_at::text AS delivery_financial_approved_at,
  c.delivery_financial_approved_by::text AS delivery_financial_approved_by,
  c.contractor_access_withdrawn_at::text AS contractor_access_withdrawn_at,
  c.contractor_access_withdrawn_by::text AS contractor_access_withdrawn_by
        FROM pmo_contracts c LEFT JOIN sites s ON s.id = c.site_id
       WHERE ${where} ORDER BY c.end_date ASC NULLS LAST, c.contract_ref LIMIT ${limit} OFFSET ${offset}`);
    return { items: rows, total: total[0]?.n ?? 0 };
  }

  async summary(auth: AuthContext): Promise<Record<string, unknown>> {
    await this.requireGrant(auth, 'view');
    const s = await this.settings();
    this.assertEnabled(s);
    const regs = await this.regions();
    if (regs !== null && regs.length === 0) {
      return { by_state: Object.fromEntries(CONTRACT_STATES.map((k) => [k, 0])), totals: [], expiring: 0, expired: 0, renewal_due: 0, total: 0, pmo_type: s.pmo_type };
    }
    const vis = this.regionFilter(regs);
    const byState = await this.door.queryRows<{ state: string; n: number }[]>(Prisma.sql`
      SELECT c.state::text AS state, count(*)::int AS n FROM pmo_contracts c LEFT JOIN sites s ON s.id = c.site_id
       WHERE ${vis} GROUP BY c.state`);
    const totals = await this.door.queryRows<{ currency: string; total_value: number; n: number }[]>(Prisma.sql`
      SELECT c.currency, coalesce(sum(c.contract_value), 0)::float8 AS total_value, count(*)::int AS n
        FROM pmo_contracts c LEFT JOIN sites s ON s.id = c.site_id
       WHERE ${vis} AND c.state IN ('awarded', 'active', 'suspended', 'renewal_pending') GROUP BY c.currency ORDER BY c.currency`);
    const counts = await this.door.queryRows<{ expiring: number; expired: number; renewal_due: number; total: number }[]>(Prisma.sql`
      SELECT (count(*) FILTER (WHERE c.state IN ('awarded', 'active', 'suspended', 'renewal_pending') AND c.end_date IS NOT NULL
              AND (c.end_date - CURRENT_DATE) BETWEEN 0 AND ${s.expiry_warn_days}))::int AS expiring,
             (count(*) FILTER (WHERE c.state = 'expired' OR (c.end_date IS NOT NULL AND (c.end_date - CURRENT_DATE) < 0 AND c.state IN ('awarded', 'active', 'suspended', 'renewal_pending'))))::int AS expired,
             (count(*) FILTER (WHERE c.state IN ('awarded', 'active', 'suspended') AND c.renewal_due_date IS NOT NULL
              AND (c.renewal_due_date - CURRENT_DATE) BETWEEN 0 AND ${s.renewal_warn_days}))::int AS renewal_due,
             count(*)::int AS total
        FROM pmo_contracts c LEFT JOIN sites s ON s.id = c.site_id WHERE ${vis}`);
    return {
      by_state: Object.fromEntries(CONTRACT_STATES.map((k) => [k, byState.find((r) => r.state === k)?.n ?? 0])),
      totals, expiring: counts[0]?.expiring ?? 0, expired: counts[0]?.expired ?? 0,
      renewal_due: counts[0]?.renewal_due ?? 0, total: counts[0]?.total ?? 0, pmo_type: s.pmo_type,
    };
  }

  async expiry(auth: AuthContext, level?: string): Promise<Record<string, unknown>> {
    await this.requireGrant(auth, 'view');
    const s = await this.settings();
    this.assertEnabled(s);
    if (level !== undefined && !['all', 'expired', 'critical', 'warning', 'ok'].includes(level)) {
      invalid(`Unknown level ${level}.`, '/level', 'invalid_enum_value');
    }
    const regs = await this.regions();
    if (regs !== null && regs.length === 0) return { items: [], settings: s };
    const rows = await this.door.queryRows<{
      contract_id: string; contract_ref: string; title_en: string; site_id: string | null; contractor_record_id: string | null;
      state: string; end_date: string | null; renewal_due_date: string | null; contract_value: number; currency: string;
      days_to_expiry: number | null; days_to_renewal: number | null;
    }[]>(Prisma.sql`
      SELECT v.contract_id::text AS contract_id, v.contract_ref, v.title_en, v.site_id::text AS site_id,
             v.contractor_record_id::text AS contractor_record_id, v.state::text AS state,
             v.end_date::text AS end_date, v.renewal_due_date::text AS renewal_due_date,
             v.contract_value::float8 AS contract_value, v.currency,
             v.days_to_expiry::int AS days_to_expiry, v.days_to_renewal::int AS days_to_renewal
        FROM pmo_contract_expiry_alerts v JOIN pmo_contracts c ON c.id = v.contract_id
        LEFT JOIN sites s ON s.id = c.site_id
       WHERE ${this.regionFilter(regs)}
       ORDER BY v.days_to_expiry ASC NULLS LAST, v.contract_ref`);
    const classify = (d: number | null, warn: number) =>
      d === null ? 'ok' : d < 0 ? 'expired' : d <= s.critical_days ? 'critical' : d <= warn ? 'warning' : 'ok';
    const today = new Date().toISOString().slice(0, 10);
    const items = rows.map((r) => ({
      ...r,
      level: classify(r.days_to_expiry, s.expiry_warn_days),
      renewal_level: classify(r.days_to_renewal, s.renewal_warn_days),
      // Construction-pack and site-ESG rules, the same math the DB doors apply.
      overdue: isOverdue(r.end_date, ['closed', 'terminated', 'expired'].includes(r.state), today),
      expiring_soon: warrantyExpiring(r.end_date, today, s.expiry_warn_days),
    })).filter((r) => level === 'all' || r.level !== 'ok' || r.renewal_level !== 'ok');
    return { items, settings: { expiry_warn_days: s.expiry_warn_days, renewal_warn_days: s.renewal_warn_days, critical_days: s.critical_days }, site_esg_labels: SITE_ESG_ASSET_LABELS };
  }

  async get(auth: AuthContext, id: string): Promise<Record<string, unknown>> {
    await this.requireGrant(auth, 'view');
    await this.requireEnabled();
    const row = await this.loadContract(id);
    await this.checkSiteRegion(auth, row);
    return this.detail(auth, row);
  }

  async create(auth: AuthContext, raw: unknown): Promise<Record<string, unknown>> {
    await this.requireGrant(auth, 'create');
    const s = await this.settings();
    this.assertEnabled(s);
    const b = parse(createSchema, raw);
    if (b.start_date && b.end_date && b.end_date < b.start_date) invalid('The end date is before the start date.', '/end_date');
    if (b.renewal_due_date && b.end_date && b.renewal_due_date > b.end_date) invalid('The renewal date is after the end date.', '/renewal_due_date');
    // Region first: a site outside the caller's regions is not visible to the existence check either,
    // and the answer for writing onto it is 403, not a misleading 422.
    await this.checkSiteRegionId(b.site_id ?? null);
    if (b.site_id && !(await this.resolveSite(b.site_id))) invalid('No site with that id.', '/site_id', 'not_found');
    if (b.contractor_record_id && !(await this.registerRecordExists('contractors', b.contractor_record_id))) {
      invalid('No contractor record with that id.', '/contractor_record_id', 'not_found');
    }
    if (b.advance_record_id && !(await this.registerRecordExists('financial_advances', b.advance_record_id))) {
      invalid('No advance record with that id.', '/advance_record_id', 'not_found');
    }
    const dupe = await this.door.queryRows<{ n: number }[]>(Prisma.sql`
      SELECT count(*)::int AS n FROM pmo_contracts WHERE contract_ref = ${b.contract_ref}`);
    if ((dupe[0]?.n ?? 0) > 0) invalid(`A contract with ref ${b.contract_ref} already exists.`, '/contract_ref', 'duplicate');
    const id = await this.door.queryRows<{ id: string }[]>(Prisma.sql`
      INSERT INTO pmo_contracts (contract_ref, title_en, title_ar, project_label, site_id, contractor_record_id,
        contract_value, currency, advance_amount, advance_record_id, start_date, end_date, signed_date, award_date,
        renewal_due_date, auto_renewal, renewal_notice_days, renewal_terms, created_by, updated_by,
        contract_role, cost_class, retention_pct, fac_ref, fac_date, bond_kind, bond_amount,
        bond_expiry_date, bond_released_date, final_account_amount, final_account_date, om_contract_id,
        origin_project_id, om_recommendation_ref, om_recommendation_date,
        delivery_financial_approved_at, delivery_financial_approved_by,
        contractor_access_withdrawn_at, contractor_access_withdrawn_by)
      VALUES (${b.contract_ref}, ${b.title_en}, ${b.title_ar ?? null}, ${b.project_label ?? null},
        ${b.site_id ?? null}::uuid, ${b.contractor_record_id ?? null}::uuid,
        ${b.contract_value ?? 0}, ${b.currency ?? s.default_currency}, ${b.advance_amount ?? 0},
        ${b.advance_record_id ?? null}::uuid,
        ${b.start_date ?? null}::date, ${b.end_date ?? null}::date, ${b.signed_date ?? null}::date, ${b.award_date ?? null}::date,
        ${b.renewal_due_date ?? null}::date, ${b.auto_renewal ?? false},
        ${b.renewal_notice_days ?? null}, ${b.renewal_terms ?? null}, ${auth.user.id}::uuid, ${auth.user.id}::uuid,
        ${b.contract_role ?? 'delivery'}, ${b.cost_class ?? null}, ${b.retention_pct ?? null},
        ${b.fac_ref ?? null}, ${b.fac_date ?? null}::date, ${b.bond_kind ?? null}, ${b.bond_amount ?? null},
        ${b.bond_expiry_date ?? null}::date, ${b.bond_released_date ?? null}::date,
        ${b.final_account_amount ?? null}, ${b.final_account_date ?? null}::date, ${b.om_contract_id ?? null}::uuid,
        ${b.origin_project_id ?? null}::uuid, ${b.om_recommendation_ref ?? null},
        ${b.om_recommendation_date ?? null}::date, ${b.delivery_financial_approved_at ?? null}::timestamptz,
        ${b.delivery_financial_approved_by ?? null}::uuid,
        ${b.contractor_access_withdrawn_at ?? null}::timestamptz,
        ${b.contractor_access_withdrawn_by ?? null}::uuid)
      RETURNING id::text AS id`);
    await this.insertEvent(id[0]!.id, 'created', auth.user.id, { contract_ref: b.contract_ref });
    return this.detail(auth, await this.loadContract(id[0]!.id));
  }

  async update(auth: AuthContext, id: string, ifMatch: string | undefined, raw: unknown): Promise<Record<string, unknown>> {
    await this.requireGrant(auth, 'edit');
    await this.requireEnabled();
    const b = parse(updateSchema, raw);
    const row = await this.loadContract(id);
    await this.checkSiteRegion(auth, row);
    // State first: editing a closed/terminated contract is a validation error
    // (422) even with a stale ETag; the precondition (412) still guards
    // editable states below.
    const renewalOnly = ['renewal_due_date', 'auto_renewal', 'renewal_notice_days', 'renewal_terms',
      // 999726: FAC, bond, final account and the O&M link are recorded while
      // the contract is live; contract_role/cost_class stay draft/awarded only.
      'retention_pct', 'fac_ref', 'fac_date', 'bond_kind', 'bond_amount', 'bond_expiry_date',
      'bond_released_date', 'final_account_amount', 'final_account_date', 'om_contract_id',
      'origin_project_id', 'om_recommendation_ref', 'om_recommendation_date',
      'delivery_financial_approved_at', 'delivery_financial_approved_by',
      'contractor_access_withdrawn_at', 'contractor_access_withdrawn_by'] as const;
    if (['closed', 'terminated'].includes(row.state) && Object.keys(b).length > 0) {
      invalid(`A ${row.state} contract takes no further edits.`, '/state');
    }
    if (!['draft', 'awarded'].includes(row.state)) {
      const extra = Object.keys(b).filter((k) => !(renewalOnly as readonly string[]).includes(k));
      if (extra.length > 0) invalid(`A ${row.state} contract changes only through amendments; only the renewal fields can be edited (${extra.join(', ')}).`, '/state');
    }
    checkIfMatch(ifMatch, row.version);
    if (b.site_id) await this.checkSiteRegionId(b.site_id);
    if (b.site_id !== undefined && b.site_id !== null && !(await this.resolveSite(b.site_id))) invalid('No site with that id.', '/site_id', 'not_found');
    if (b.contractor_record_id !== undefined && b.contractor_record_id !== null && !(await this.registerRecordExists('contractors', b.contractor_record_id))) {
      invalid('No contractor record with that id.', '/contractor_record_id', 'not_found');
    }
    if (b.advance_record_id !== undefined && b.advance_record_id !== null && !(await this.registerRecordExists('financial_advances', b.advance_record_id))) {
      invalid('No advance record with that id.', '/advance_record_id', 'not_found');
    }
    const start = b.start_date !== undefined ? b.start_date : row.start_date;
    const end = b.end_date !== undefined ? b.end_date : row.end_date;
    if (start && end && end < start) invalid('The end date is before the start date.', '/end_date');
    const renewal = b.renewal_due_date !== undefined ? b.renewal_due_date : row.renewal_due_date;
    if (renewal && end && renewal > end) invalid('The renewal date is after the end date.', '/renewal_due_date');
    const fields: Prisma.Sql[] = [];
    const put = (col: string, v: unknown, cast = '') => {
      if (v !== undefined) fields.push(Prisma.sql`${Prisma.raw(col)} = ${v}${Prisma.raw(cast)}`);
    };
    put('title_en', b.title_en);
    put('title_ar', b.title_ar);
    put('project_label', b.project_label);
    put('site_id', b.site_id, '::uuid');
    put('contractor_record_id', b.contractor_record_id, '::uuid');
    put('contract_value', b.contract_value);
    put('currency', b.currency);
    put('advance_amount', b.advance_amount);
    put('advance_record_id', b.advance_record_id, '::uuid');
    put('start_date', b.start_date, '::date');
    put('end_date', b.end_date, '::date');
    put('signed_date', b.signed_date, '::date');
    put('award_date', b.award_date, '::date');
    put('renewal_due_date', b.renewal_due_date, '::date');
    put('auto_renewal', b.auto_renewal);
    put('renewal_notice_days', b.renewal_notice_days);
    put('renewal_terms', b.renewal_terms);
    put('contract_role', b.contract_role);
    put('cost_class', b.cost_class);
    put('retention_pct', b.retention_pct);
    put('fac_ref', b.fac_ref);
    put('fac_date', b.fac_date, '::date');
    put('bond_kind', b.bond_kind);
    put('bond_amount', b.bond_amount);
    put('bond_expiry_date', b.bond_expiry_date, '::date');
    put('bond_released_date', b.bond_released_date, '::date');
    put('final_account_amount', b.final_account_amount);
    put('final_account_date', b.final_account_date, '::date');
    put('om_contract_id', b.om_contract_id, '::uuid');
    put('origin_project_id', b.origin_project_id, '::uuid');
    put('om_recommendation_ref', b.om_recommendation_ref);
    put('om_recommendation_date', b.om_recommendation_date, '::date');
    put('delivery_financial_approved_at', b.delivery_financial_approved_at, '::timestamptz');
    put('delivery_financial_approved_by', b.delivery_financial_approved_by, '::uuid');
    put('contractor_access_withdrawn_at', b.contractor_access_withdrawn_at, '::timestamptz');
    put('contractor_access_withdrawn_by', b.contractor_access_withdrawn_by, '::uuid');
    // 999726: bond/final-account settlement guard (DB trigger is the backstop).
    if (await this.omFacEnabled()) {
      const errs = bondFinalAccountErrors({
        role: b.contract_role ?? row.contract_role,
        facDate: b.fac_date !== undefined ? b.fac_date : row.fac_date,
        bondAmount: b.bond_amount !== undefined ? b.bond_amount : row.bond_amount,
        bondReleasedDate: b.bond_released_date !== undefined ? b.bond_released_date : row.bond_released_date,
        finalAccountDate: b.final_account_date !== undefined ? b.final_account_date : row.final_account_date,
      });
      if (errs.length) invalid(errs[0]!.message, errs[0]!.path, errs[0]!.code);
      const seq = facSequenceErrors({
        facRef: b.fac_ref !== undefined ? b.fac_ref : row.fac_ref,
        facDate: b.fac_date !== undefined ? b.fac_date : row.fac_date,
        omRecommendationRef: b.om_recommendation_ref !== undefined ? b.om_recommendation_ref : row.om_recommendation_ref,
        omRecommendationDate: b.om_recommendation_date !== undefined ? b.om_recommendation_date : row.om_recommendation_date,
        deliveryFinancialApprovedAt: b.delivery_financial_approved_at !== undefined ? b.delivery_financial_approved_at : row.delivery_financial_approved_at,
        contractorAccessWithdrawnAt: b.contractor_access_withdrawn_at !== undefined ? b.contractor_access_withdrawn_at : row.contractor_access_withdrawn_at,
      });
      if (seq.length) invalid(seq[0]!.message, seq[0]!.path, seq[0]!.code);
    }
    if (fields.length > 0) {
      fields.push(Prisma.sql`updated_by = ${auth.user.id}::uuid`);
      await this.door.queryRows(Prisma.sql`UPDATE pmo_contracts SET ${Prisma.join(fields, ', ')} WHERE id = ${id}::uuid`);
    }
    return this.detail(auth, await this.loadContract(id));
  }

  async transition(auth: AuthContext, id: string, raw: unknown): Promise<Record<string, unknown>> {
    await this.requireGrant(auth, 'edit');
    const s = await this.settings();
    this.assertEnabled(s);
    const b = parse(transitionSchema, raw);
    const row = await this.loadContract(id);
    await this.checkSiteRegion(auth, row);
    if (b.to_state === row.state) invalid(`The contract is already ${row.state}.`, '/to_state');
    if (s.require_reason && !b.reason) invalid('A reason is required for a lifecycle move.', '/reason');
    const allowed = await this.door.queryRows<{ ok: boolean }[]>(Prisma.sql`
      SELECT pmo_contract_allowed_transition(${row.state}::pmo_contract_state, ${b.to_state}::pmo_contract_state) AS ok`);
    if (!allowed[0]?.ok) invalid(`A contract cannot move from ${row.state} to ${b.to_state}.`, '/to_state', 'invalid_transition');
    // 999726: a delivery contract never closes without its O&M contract
    // (om_contract_id, or an O&M contract for the same site/project); the DB
    // trigger is the backstop. Termination is not closure and stays allowed.
    if (b.to_state === 'closed' && row.contract_role === 'delivery' && await this.omFacEnabled()) {
      const om = await this.door.queryRows<{ ok: boolean }[]>(Prisma.sql`
        SELECT EXISTS (
          SELECT 1 FROM pmo_contracts o
           WHERE o.contract_role = 'om' AND o.state IN ('awarded', 'active', 'suspended', 'renewal_pending', 'expired', 'closed')
             AND (o.id = ${row.om_contract_id}::uuid
                  OR (${row.site_id}::uuid IS NOT NULL AND o.site_id = ${row.site_id}::uuid)
                  OR (${row.project_label}::text IS NOT NULL AND o.project_label = ${row.project_label}))) AS ok`);
      const errs = deliveryCloseErrors({ role: row.contract_role, toState: b.to_state, hasOmContract: om[0]?.ok === true, contractorAccessWithdrawn: row.contractor_access_withdrawn_at !== null });
      if (errs.length) invalid(errs[0]!.message, errs[0]!.path, errs[0]!.code);
    }
    const closing = b.to_state === 'closed' || b.to_state === 'terminated';
    const closureReason = b.closure_reason ?? b.reason ?? null;
    if (closing && !closureReason) invalid('A closure reason is required to close or terminate a contract.', '/closure_reason');
    const sets: Prisma.Sql[] = [
      Prisma.sql`state = ${b.to_state}::pmo_contract_state`,
      Prisma.sql`updated_by = ${auth.user.id}::uuid`,
    ];
    if (closing) sets.push(Prisma.sql`closed_at = now()`, Prisma.sql`closure_reason = ${closureReason}`);
    if (b.to_state === 'awarded') sets.push(Prisma.sql`award_date = coalesce(award_date, CURRENT_DATE)`);
    await this.door.queryRows(Prisma.sql`
      UPDATE pmo_contracts SET ${Prisma.join(sets, ', ')} WHERE id = ${id}::uuid`);
    const event = b.to_state === 'awarded' ? 'awarded' : b.to_state === 'active' ? (row.state === 'suspended' ? 'resumed' : 'activated')
      : b.to_state === 'suspended' ? 'suspended' : b.to_state === 'expired' ? 'expired'
      : b.to_state === 'renewal_pending' ? 'renewal_started' : b.to_state === 'closed' ? 'closed' : 'terminated';
    await this.insertEvent(id, event, auth.user.id, { from: row.state, to: b.to_state, reason: b.reason ?? null, closure_reason: closureReason });
    return this.detail(auth, await this.loadContract(id));
  }

  /** 999726: finance_hub.om_fac_retention switch (default OFF, fields inert). */
  private async omFacEnabled(): Promise<boolean> {
    const rows = await this.door.queryRows<{ s: Record<string, unknown> | null }[]>(Prisma.sql`
      SELECT ui_features_json() -> 'sections' -> 'finance_hub' AS s`);
    return omFacSettings(rows[0]?.s).enabled;
  }

  private async loadAmendment(contractId: string, amendmentId: string): Promise<AmendmentRow> {
    this.assertUuid(amendmentId, '/amendment_id');
    const r = await this.door.queryRows<AmendmentRow[]>(Prisma.sql`
      SELECT ${AMENDMENT_COLS} FROM pmo_contract_amendments a WHERE a.id = ${amendmentId}::uuid AND a.contract_id = ${contractId}::uuid`);
    if (!r[0]) throw new ProblemException(404, 'not_found', { detail: 'No amendment with that id on this contract.' });
    return r[0];
  }

  async addAmendment(auth: AuthContext, id: string, raw: unknown): Promise<AmendmentRow> {
    await this.requireGrant(auth, 'edit');
    await this.requireEnabled();
    const b = parse(amendmentSchema, raw);
    const row = await this.loadContract(id);
    await this.checkSiteRegion(auth, row);
    if (!['awarded', 'active', 'suspended', 'renewal_pending'].includes(row.state)) {
      invalid(`A ${row.state} contract takes no amendments; a draft contract is edited directly.`, '/state');
    }
    if (b.new_end_date && row.start_date && b.new_end_date < row.start_date) invalid('The new end date is before the start date.', '/new_end_date');
    if ((b.value_delta ?? 0) !== 0 && row.contract_value + (b.value_delta ?? 0) < 0) invalid('The amendment would take the contract value below zero.', '/value_delta');
    const no = await this.door.queryRows<{ n: number }[]>(Prisma.sql`
      SELECT coalesce(max(amendment_no), 0)::int + 1 AS n FROM pmo_contract_amendments WHERE contract_id = ${id}::uuid`);
    const r = await this.door.queryRows<AmendmentRow[]>(Prisma.sql`
      INSERT INTO pmo_contract_amendments (contract_id, amendment_no, amendment_type, title, value_delta, new_end_date,
        effective_date, reason, created_by, updated_by)
      VALUES (${id}::uuid, ${no[0]!.n}, ${b.amendment_type}, ${b.title}, ${b.value_delta ?? 0},
        ${b.new_end_date ?? null}::date, ${b.effective_date ?? null}::date, ${b.reason ?? null},
        ${auth.user.id}::uuid, ${auth.user.id}::uuid)
      RETURNING id::text AS id, contract_id::text AS contract_id, amendment_no, amendment_type, title,
        value_delta::float8 AS value_delta, new_end_date::text AS new_end_date, status,
        effective_date::text AS effective_date, reason, created_at::text AS created_at, updated_at::text AS updated_at`);
    return r[0]!;
  }

  async updateAmendment(auth: AuthContext, id: string, amendmentId: string, raw: unknown): Promise<AmendmentRow> {
    await this.requireGrant(auth, 'edit');
    await this.requireEnabled();
    const b = parse(amendmentUpdateSchema, raw);
    const row = await this.loadContract(id);
    await this.checkSiteRegion(auth, row);
    const a = await this.loadAmendment(id, amendmentId);
    if (a.status !== 'draft') invalid('Only a draft amendment can be edited.', '/status');
    if (b.new_end_date && row.start_date && b.new_end_date < row.start_date) invalid('The new end date is before the start date.', '/new_end_date');
    if (b.value_delta !== undefined && row.contract_value + b.value_delta < 0) invalid('The amendment would take the contract value below zero.', '/value_delta');
    const fields: Prisma.Sql[] = [];
    const put = (col: string, v: unknown, cast = '') => {
      if (v !== undefined) fields.push(Prisma.sql`${Prisma.raw(col)} = ${v}${Prisma.raw(cast)}`);
    };
    put('amendment_type', b.amendment_type);
    put('title', b.title);
    put('value_delta', b.value_delta);
    put('new_end_date', b.new_end_date, '::date');
    put('effective_date', b.effective_date, '::date');
    put('reason', b.reason);
    if (fields.length > 0) {
      fields.push(Prisma.sql`updated_by = ${auth.user.id}::uuid`);
      await this.door.queryRows(Prisma.sql`UPDATE pmo_contract_amendments SET ${Prisma.join(fields, ', ')} WHERE id = ${amendmentId}::uuid`);
    }
    return this.loadAmendment(id, amendmentId);
  }

  async approveAmendment(auth: AuthContext, id: string, amendmentId: string): Promise<AmendmentRow> {
    await this.requireGrant(auth, 'approve');
    await this.requireEnabled();
    const row = await this.loadContract(id);
    await this.checkSiteRegion(auth, row);
    const a = await this.loadAmendment(id, amendmentId);
    if (a.status !== 'draft') invalid(`Only a draft amendment can be approved (this one is ${a.status}).`, '/status');
    await this.door.queryRows(Prisma.sql`
      UPDATE pmo_contract_amendments SET status = 'approved', updated_by = ${auth.user.id}::uuid WHERE id = ${amendmentId}::uuid`);
    return this.loadAmendment(id, amendmentId);
  }

  async rejectAmendment(auth: AuthContext, id: string, amendmentId: string, raw: unknown): Promise<AmendmentRow> {
    await this.requireGrant(auth, 'approve');
    await this.requireEnabled();
    const b = parse(reasonSchema, raw);
    const row = await this.loadContract(id);
    await this.checkSiteRegion(auth, row);
    const a = await this.loadAmendment(id, amendmentId);
    if (a.status !== 'draft') invalid(`Only a draft amendment can be rejected (this one is ${a.status}).`, '/status');
    await this.door.queryRows(Prisma.sql`
      UPDATE pmo_contract_amendments SET status = 'rejected', reason = coalesce(${b.reason ?? null}, reason),
        updated_by = ${auth.user.id}::uuid WHERE id = ${amendmentId}::uuid`);
    return this.loadAmendment(id, amendmentId);
  }

  async applyAmendment(auth: AuthContext, id: string, amendmentId: string): Promise<Record<string, unknown>> {
    await this.requireGrant(auth, 'approve');
    const s = await this.settings();
    this.assertEnabled(s);
    const row = await this.loadContract(id);
    await this.checkSiteRegion(auth, row);
    const a = await this.loadAmendment(id, amendmentId);
    if (s.amendment_approval_levels > 1 && a.status !== 'approved') {
      invalid(`With ${s.amendment_approval_levels} approval levels an amendment must be approved before it is applied (this one is ${a.status}).`, '/status');
    }
    if (a.status !== 'draft' && a.status !== 'approved') invalid(`Only a draft or approved amendment can be applied (this one is ${a.status}).`, '/status');
    if (!['awarded', 'active', 'renewal_pending'].includes(row.state)) {
      invalid(`Amendments apply only while the contract is awarded, active or in renewal (it is ${row.state}).`, '/state');
    }
    // The trigger moves the value and the end date onto the contract and records the event; it refuses a move below zero
    // or behind the applied amendment, so the check here only keeps the answer a clean 422.
    if (row.contract_value + a.value_delta < 0) invalid('The amendment would take the contract value below zero.', '/value_delta');
    if (a.new_end_date && row.start_date && a.new_end_date < row.start_date) invalid('The new end date is before the start date.', '/new_end_date');
    // A renewal date that is not the default (the old end date, which follows the term) must stay on or before the new end.
    if (a.new_end_date && row.renewal_due_date && a.new_end_date < row.renewal_due_date && row.renewal_due_date !== row.end_date) {
      invalid('The new end date is before the renewal date; move the renewal date first.', '/new_end_date');
    }
    await this.door.queryRows(Prisma.sql`
      UPDATE pmo_contract_amendments SET status = 'applied', updated_by = ${auth.user.id}::uuid WHERE id = ${amendmentId}::uuid`);
    return this.detail(auth, await this.loadContract(id));
  }

  async startRenewal(auth: AuthContext, id: string, raw: unknown): Promise<Record<string, unknown>> {
    await this.requireGrant(auth, 'edit');
    const s = await this.settings();
    this.assertEnabled(s);
    const b = parse(reasonSchema, raw);
    const row = await this.loadContract(id);
    await this.checkSiteRegion(auth, row);
    if (!['active', 'expired'].includes(row.state)) invalid(`Only an active or expired contract can start renewal (this one is ${row.state}).`, '/state');
    if (s.require_reason && !b.reason) invalid('A reason is required to start a renewal.', '/reason');
    await this.door.queryRows(Prisma.sql`
      UPDATE pmo_contracts SET state = 'renewal_pending'::pmo_contract_state, updated_by = ${auth.user.id}::uuid WHERE id = ${id}::uuid`);
    await this.insertEvent(id, 'renewal_started', auth.user.id, { from: row.state, reason: b.reason ?? null });
    return this.detail(auth, await this.loadContract(id));
  }

  async completeRenewal(auth: AuthContext, id: string, raw: unknown): Promise<Record<string, unknown>> {
    await this.requireGrant(auth, 'edit');
    const s = await this.requireEnabled();
    // Completing a renewal writes and applies its renewal amendment in one step, so with more than one
    // approval level the caller must also hold approve: the approval authority is exercised, never bypassed.
    if (s.amendment_approval_levels > 1) await this.requireGrant(auth, 'approve');
    const b = parse(renewalCompleteSchema, raw);
    const row = await this.loadContract(id);
    await this.checkSiteRegion(auth, row);
    if (row.state !== 'renewal_pending') invalid(`Only a contract in renewal can complete it (this one is ${row.state}).`, '/state');
    if (s.require_reason && !b.reason) invalid('A reason is required to complete a renewal.', '/reason');
    if (row.start_date && b.new_end_date < row.start_date) invalid('The new end date is before the start date.', '/new_end_date');
    if (row.end_date && b.new_end_date <= row.end_date) invalid('A renewal extends the term: the new end date must be after the current end date.', '/new_end_date');
    if (row.renewal_due_date && b.new_end_date < row.renewal_due_date && row.renewal_due_date !== row.end_date) {
      invalid('The new end date is before the renewal date; move the renewal date first.', '/new_end_date');
    }
    if (row.contract_value + (b.value_delta ?? 0) < 0) invalid('The renewal would take the contract value below zero.', '/value_delta');
    const no = await this.door.queryRows<{ n: number }[]>(Prisma.sql`
      SELECT coalesce(max(amendment_no), 0)::int + 1 AS n FROM pmo_contract_amendments WHERE contract_id = ${id}::uuid`);
    const a = await this.door.queryRows<{ id: string }[]>(Prisma.sql`
      INSERT INTO pmo_contract_amendments (contract_id, amendment_no, amendment_type, title, value_delta, new_end_date,
        status, reason, created_by, updated_by)
      VALUES (${id}::uuid, ${no[0]!.n}, 'renewal', 'Renewal', ${b.value_delta ?? 0}, ${b.new_end_date}::date,
        'approved', ${b.reason ?? null}, ${auth.user.id}::uuid, ${auth.user.id}::uuid)
      RETURNING id::text AS id`);
    await this.door.queryRows(Prisma.sql`
      UPDATE pmo_contract_amendments SET status = 'applied', updated_by = ${auth.user.id}::uuid WHERE id = ${a[0]!.id}::uuid`);
    await this.door.queryRows(Prisma.sql`
      UPDATE pmo_contracts SET state = 'active'::pmo_contract_state, updated_by = ${auth.user.id}::uuid WHERE id = ${id}::uuid`);
    await this.insertEvent(id, 'renewal_completed', auth.user.id, { amendment_no: no[0]!.n, new_end_date: b.new_end_date, value_delta: b.value_delta ?? 0, reason: b.reason ?? null });
    return this.detail(auth, await this.loadContract(id));
  }

  // --- Construction pack (9927) and site ESG / asset lifecycle (10948) ---
  // One scope rule for both packs, checked in the API and again in SQL: reads need the
  // contract_lifecycle view grant in at least one region, and the SQL doors filter every record to
  // the caller's view regions and project memberships (fail closed on an unresolvable reference).
  // Writes need the edit grant here and admin.settings in SQL, a reason, and are audited there.
  private async constructionOne(sql: Prisma.Sql): Promise<Record<string, unknown>> {
    const rows = await this.door.queryRows<{ j: Record<string, unknown> }[]>(sql);
    return rows[0]!.j;
  }
  private async requirePackView(auth: AuthContext): Promise<void> {
    await this.requireGrant(auth, 'view');
    await this.access.requireRegions('contract_lifecycle', 'view');
  }
  async constructionSettings(auth: AuthContext) {
    await this.requirePackView(auth);
    return this.constructionOne(Prisma.sql`SELECT construction_pack_settings_state() AS j`);
  }
  async saveConstructionSettings(auth: AuthContext, raw: unknown) {
    await this.requireGrant(auth, 'edit');
    const b = parse(constructionSettingsSchema, raw);
    return this.constructionOne(Prisma.sql`SELECT admin_set_construction_pack_settings(${JSON.stringify(b.settings)}::jsonb, ${b.reason}::text, ${b.version ?? null}::int) AS j`);
  }
  async construction(auth: AuthContext) {
    await this.requirePackView(auth);
    return this.constructionOne(Prisma.sql`SELECT construction_pack_json() AS j`);
  }
  async constructionDeadlines(auth: AuthContext) {
    await this.requirePackView(auth);
    return this.constructionOne(Prisma.sql`SELECT construction_deadlines_json() AS j`);
  }
  async saveConstruction(auth: AuthContext, kind: string, raw: unknown) {
    await this.requireGrant(auth, 'edit');
    const b = parse(constructionSaveSchema, raw);
    return this.constructionOne(Prisma.sql`SELECT construction_pack_save(${kind}::text, ${JSON.stringify(b.record)}::jsonb, ${b.reason}::text) AS j`);
  }
  /** Construction pack rules assess (9927, compute-only): notice deadline, overdue, LTIFR,
   * final-account balance and delay recovery over caller-supplied figures; writes nothing. */
  async constructionAssess(auth: AuthContext, raw: unknown) {
    await this.requirePackView(auth);
    const b = parse(z.object({
      event_date: dateStr.optional(), notice_days: z.number().int().min(0).max(3650).optional(),
      deadline: dateStr.nullable().optional(), done: z.boolean().optional(), today: dateStr.optional(),
      lost_time_injuries: z.number().min(0).optional(), man_hours: z.number().min(0).optional(),
      final_account: z.object({ original: money, variations: z.number().finite(), claims: z.number().finite(),
        deductions: money, previouslyPaid: money }).strict().optional(),
      delay_days: z.number().min(0).optional(), recovered_days: z.number().min(0).optional(),
    }).strict(), raw);
    const today = b.today ?? new Date().toISOString().slice(0, 10);
    return {
      ...(b.event_date && b.notice_days !== undefined ? { notice_deadline: noticeDeadline(b.event_date, b.notice_days) } : {}),
      ...(b.deadline !== undefined ? { overdue: isOverdue(b.deadline, b.done ?? false, today) } : {}),
      ...(b.lost_time_injuries !== undefined && b.man_hours !== undefined ? { ltifr: ltifr(b.lost_time_injuries, b.man_hours) } : {}),
      ...(b.final_account ? { final_account_balance: finalAccountBalance(b.final_account) } : {}),
      ...(b.delay_days !== undefined && b.recovered_days !== undefined ? { recovery_pct: recoveryPct(b.delay_days, b.recovered_days) } : {}),
    };
  }

  /** Site ESG / asset rules assess (10948, compute-only): CO2e, ESG score, next maintenance,
   * warranty days left and expiry flag over caller-supplied figures; writes nothing. */
  async siteEsgAssetAssess(auth: AuthContext, raw: unknown) {
    await this.requirePackView(auth);
    const b = parse(z.object({
      diesel_litres: z.number().min(0).optional(), grid_kwh: z.number().min(0).optional(),
      solar_kwh: z.number().min(0).optional(), waste_kg: z.number().min(0).optional(),
      recycled_kg: z.number().min(0).optional(), permit_status: z.string().max(60).nullable().optional(),
      community_incidents: z.number().int().min(0).optional(),
      last_maintenance: dateStr.nullable().optional(), maintenance_interval_days: z.number().int().min(1).max(3650).nullable().optional(),
      warranty_end: dateStr.nullable().optional(), today: dateStr.optional(), alert_days: z.number().int().min(0).max(3650).optional(),
    }).strict(), raw);
    const today = b.today ?? new Date().toISOString().slice(0, 10);
    return {
      labels: SITE_ESG_ASSET_LABELS,
      ...(b.diesel_litres !== undefined && b.grid_kwh !== undefined ? { co2e_kg: co2eKg(b.diesel_litres, b.grid_kwh) } : {}),
      ...(b.grid_kwh !== undefined && b.solar_kwh !== undefined && b.waste_kg !== undefined && b.recycled_kg !== undefined
        ? { esg_score: esgScore({ gridKwh: b.grid_kwh, solarKwh: b.solar_kwh, wasteKg: b.waste_kg, recycledKg: b.recycled_kg,
            permitStatus: b.permit_status ?? null, communityIncidents: b.community_incidents ?? 0 }) } : {}),
      ...(b.last_maintenance !== undefined ? { next_maintenance: nextMaintenance(b.last_maintenance, b.maintenance_interval_days ?? null) } : {}),
      ...(b.warranty_end !== undefined ? { warranty_days_left: daysLeft(b.warranty_end, today),
        warranty_expiring: warrantyExpiring(b.warranty_end, today, b.alert_days ?? 60) } : {}),
    };
  }

  async siteEsgAssetSettings(auth: AuthContext) {
    await this.requirePackView(auth);
    return this.constructionOne(Prisma.sql`SELECT site_esg_asset_settings_state() AS j`);
  }
  async saveSiteEsgAssetSettings(auth: AuthContext, raw: unknown) {
    await this.requireGrant(auth, 'edit');
    const b = parse(siteEsgAssetSettingsSchema, raw);
    return this.constructionOne(Prisma.sql`SELECT admin_set_site_esg_asset_settings(${JSON.stringify(b.settings)}::jsonb, ${b.reason}::text, ${b.version ?? null}::int) AS j`);
  }
  async siteEsgAsset(auth: AuthContext) {
    await this.requirePackView(auth);
    return this.constructionOne(Prisma.sql`SELECT site_esg_asset_json() AS j`);
  }
  async siteEsg(auth: AuthContext, period?: string) {
    await this.requirePackView(auth);
    if (period !== undefined && !/^[A-Za-z0-9][A-Za-z0-9-]{0,31}$/.test(period)) invalid('Use a period such as YYYY-MM.', '/period');
    return this.constructionOne(Prisma.sql`SELECT site_esg_json(${period ?? null}::text) AS j`);
  }
  async assetLifecycle(auth: AuthContext) {
    await this.requirePackView(auth);
    return this.constructionOne(Prisma.sql`SELECT asset_lifecycle_json() AS j`);
  }
  async saveSiteEsgAsset(auth: AuthContext, kind: string, raw: unknown) {
    await this.requireGrant(auth, 'edit');
    const b = parse(siteEsgAssetSaveSchema, raw);
    return this.constructionOne(Prisma.sql`SELECT site_esg_asset_save(${kind}::text, ${JSON.stringify(b.record)}::jsonb, ${b.reason}::text) AS j`);
  }
}
