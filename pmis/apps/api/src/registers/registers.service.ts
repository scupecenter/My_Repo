import { historyPage, historyPageQuery } from '../workflow/history-page';
import { transitionNoteSchema } from '../workflow/note-schema';
import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService, DbAction } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { decodeCursor, encodeCursor, likePattern, parseLimit } from '../common/cursor';
import { parseSiteSearch, pastedSearchResult, siteScope, type PastedSearchDto } from '../common/site-search';
import { parseIfMatch } from '../common/etag';
import { RISK_DEFAULT, riskThresholdsOf, type RiskThresholds } from '../common/rag';
import { ProblemException, problems } from '../common/problem';
import { TS_TEXT, oneParam } from '../common/query';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';
import { DbCallService } from '../db/db-call.service';
import { acceptanceSettings, shouldOpenSnag, snagText } from '../acceptance/acceptance-rules';
import { FilterCatalogService } from '../views/filter-catalog.service';
import { setVia } from '../db/via';
import { resolveMentions } from '../db/mentions';
import { commentRowById, commentSchema, commentPostSql, listCommentRows } from '../comments/comment-engine';
import { evidenceDot } from '../site-master/evidence-dot';
import { normaliseNumber } from './duplicate-numbers';
import { REGISTER_PERSPECTIVE_DOMAINS, classifyAllRegisters, dashboardReportScope, perspectiveOf, registerPerspectives, type Perspective } from './register-perspectives.rules';
import { withSlaDueDate, workOrderAiDraft, workOrderErrors, workOrderSettings, workOrderSummary, type WorkOrderSettings } from './work-orders.rules';
import { blockingNcrs, capaClosureErrorsFor, capaDueDate, failureEventKey, qualityCapaSettings, reinspectionGate, severityOpensNcr, type QualityCapaSettings } from './quality-capa.rules';
import {
  INITIATION_QUALITY_PERMISSIONS, INITIATION_QUALITY_ROLE_MATRIX, assessInitiationQualityPlan,
  assessInitiationQualityRoleHolders, buildInitiationQualityAiDraft, effectiveInitiationQualitySettings,
  initiationAcceptanceGate, initiationQualityAuthority, ncrEscalationReport,
  type InitiationQualityPlan, type NcrReportRow,
} from './initiation-quality.rules';
import { riskBand, riskScore } from '../dashboard/dashboard-extras.rules';
import { DocumentsService } from '../documents/documents.service';
import { FinanceControlsService } from '../finance-hub/finance-controls.service';
import { WorkflowService } from '../workflow/workflow.service';
import { MatrixAssigneeDto, TaskViewService, UserRefDto, accountStatus, levelCode } from '../documents/task-view.service';
import { assertSeparationOfDuties } from '../approvals-engine/sod';
import { DbDoorService } from '../platform/db-door';


export type RegisterTransition = 'submit' | 'review' | 'approve' | 'reject';

export interface TransitionInfo {
  step_ids: string[];
  skipped_levels: number[];
  unlocked_task_ids: string[];
  votes_missing?: number;
  returned_to_level?: number;
}

const STATES = ['entry', 'in_review', 'in_approval', 'approved', 'voided'];
const TRIAGE_STATES = ['pending', 'accepted', 'rejected', 'duplicate', 'deferred'];
/** 0340: one triage decision (accept / reject / merge duplicate / defer). The note is required for reject and merge (the database checks again). */
const triageSchema = z
  .object({
    action: z.enum(['accept', 'reject', 'merge', 'defer']),
    note: z.string().trim().min(1).max(2000).optional(),
    duplicate_of: uuidSchema.optional(),
  })
  .strict();
const OPEN_STATES = ['entry', 'in_review', 'in_approval'];

const createSchema = z
  .object({
    site_id: z.guid().optional(),
    record_type: z.string().min(1).max(40).optional(),
    data: z.record(z.string(), z.unknown()),
    custom: z.record(z.string(), z.unknown()).optional(),
    external_party_id: z.guid().nullable().optional(),
  })
  .strict();
const duplicateSchema = z
  .object({
    copies: z.number().int().min(1).max(50).default(1),
    target_site_id: z.guid().nullable().optional(),
    copy_files: z.boolean().default(false),
    copy_links: z.boolean().default(true),
  })
  .strict();
/** Field types that point at another thing (a person, a team, a site, a warehouse item): "copy links" off leaves them empty in the copy. */
const LINK_FIELD_TYPES = ['user', 'multi_user', 'multi_site', 'external_team', 'warehouse_item'];
const patchSchema = z
  .object({
    data: z.record(z.string(), z.unknown()).optional(),
    custom: z.record(z.string(), z.unknown()).optional(),
    external_party_id: z.guid().nullable().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'send at least one field');
const noteSchema = transitionNoteSchema.extend({
    break_glass_reason: z.string().trim().min(10).max(1000).optional(),
  }).strict();
const transferSchema = z.object({ note: z.string().trim().max(2000).optional() }).strict();
const convertSchema = z
  .object({
    values: z
      .object({
        organiser: z.guid().optional(),
        attendee_users: z.array(z.guid()).max(200).optional(),
        linked_site_ids: z.array(z.guid()).max(500).optional(),
        action_items_list: z.array(z.record(z.string(), z.unknown())).max(200).optional(),
      })
      .strict(),
    reason: z.string().trim().min(3).max(1000),
  })
  .strict();
const reasonSchema = z.object({ reason: z.string().trim().min(1).max(2000), confirm_text: z.string().optional() }).passthrough();
/** 0103 (0.15.22): a lock reason is at least 3 characters (the table checks the same). */
const lockReasonSchema = z.object({ reason: z.string().trim().min(3).max(2000) }).passthrough();
const cancelSnagSchema = z.object({ reason: z.string().trim().min(3).max(1000) }).strict();

interface RecordRow {
  id: string;
  entity_id: string;
  version_no: number;
  supersedes_id: string | null;
  is_current: boolean;
  register_key: string;
  record_type: string | null;
  site_id: string | null;
  site_code: string | null;
  region_id: number | null;
  state: string;
  current_level: number;
  levels_required: number;
  n_levels: number;
  pinned: string | null;
  data: Record<string, unknown>;
  custom: Record<string, unknown>;
  external_party_id: string | null;
  return_count: number;
  last_return_note: string | null;
  self_approval: boolean;
  /** 0093: approved directly by the historical Master import (the Admin override badge) */
  historical_direct_approved: boolean;
  task_id: string | null;
  task_code: string | null;
  created_by: string | null;
  created_at: Date;
  updated_at: Date;
  approved_at: Date | null;
  approved_by: string | null;
  source: string;
  version: number;
  kind: string | null;
  cell_id: string | null;
  rule: string | null;
  has_holder: boolean | null;
  is_holder: boolean | null;
  votes_needed: bigint | null;
  votes_done: bigint | null;
  entry_holder: boolean;
  triage_state: string | null;
  triage_note: string | null;
  triage_by: string | null;
  triage_at: Date | null;
  triage_duplicate_of: string | null;
  triage_holder: boolean | null;
  triage_has_holder: boolean | null;
  pin_holds: boolean | null;
  ball_since: Date | null;
  ball_held_wd: number | null;
  has_open: boolean;
  /** 6021: the record this one recurs from (the previous occurrence), when the visible current version of it exists */
  recurrence_of_id: string | null;
  recurrence_of_state: string | null;
  locked: boolean;
  warnings: unknown[] | null;
  purchase_requests: Record<string, unknown> | null;
  total: bigint | null;
  ts: string;
}

interface DefRow {
  register_key: string;
  name_en: string;
  name_ar: string | null;
  module_key: string;
  site_scoped: boolean;
  multiple_per_site: boolean;
  record_types: string[];
  site_optional_types?: string[];
  rules?: { site_link?: string } | null;
  approval_levels: number;
  triage_enabled: boolean;
}

interface FieldRow {
  default_value?: unknown;
  prefill_from_last?: boolean;
  warn_duplicates?: boolean;
  register_key: string;
  code: string;
  label_en: string;
  label_ar: string | null;
  field_type: string;
  required: boolean;
  derived: boolean;
  options: unknown;
  in_list: boolean;
  section: string | null;
  section_ar: string | null;
  list_catalogue: string | null;
  applies_to_types?: string[];
  deprecated_by?: string | null;
}

interface ChildColumn { code: string; label_en?: string; label_ar?: string | null; type: string; required?: boolean; list_catalogue?: string }
interface CatalogueInfo {
  ref: { code: string; status: string; critical: boolean; allow_other: boolean };
  options: { value: string; label_en: string; label_ar: string | null; groups?: string[]; colour?: string | null; kind: string }[];
  all: Set<string>;
}
const childColumns = (f: { field_type: string; options: unknown }): ChildColumn[] =>
  f.field_type === 'child_list' && f.options && typeof f.options === 'object' && Array.isArray((f.options as { columns?: unknown }).columns)
    ? ((f.options as { columns: ChildColumn[] }).columns)
    : [];
const isUuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

const FIELD_ENTITY: Record<string, string> = {
  procurement: 'procurement', gecol: 'gecol', hlc: 'hlc', permits_hse: 'permit',
  quality: 'quality', issues: 'issue', risks: 'risk', change_control: 'change_request', readiness_handover: 'readiness',
  as_built: 'as_built', meetings: 'meeting', rf_design: 'rf_design', acquisition: 'acquisition', contractors: 'external_party',
};

/** 0054 (Q220): the streams a permit is entered on, as the `permit_stream` list shows them. */
const PERMIT_STREAMS: Record<string, { label_en: string; label_ar: string }> = {
  CW: { label_en: 'Civil Works (CW)', label_ar: 'الأعمال المدنية (CW)' },
  TE: { label_en: 'Installation (TE)', label_ar: 'التركيب (TE)' },
  ACQ: { label_en: 'Acquisition / RF & Design', label_ar: 'الاستحواذ / التصميم' },
  OM: { label_en: 'O&M', label_ar: 'التشغيل والصيانة' },
};

@Injectable()
export class RegistersService {
  constructor(
    private readonly db: DbService,
    private readonly dbCall: DbCallService,
    private readonly door: DbDoorService,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
    private readonly view: TaskViewService,
    private readonly workflow: WorkflowService,
    private readonly documents: DocumentsService,
    private readonly filters: FilterCatalogService,
    private readonly finance: FinanceControlsService,
  ) {}

  /** GR-7: an invoice saved as Paid is refused while the payment switch is on and the 3-way match flags its order (the save is rolled back with the request). */
  private async paymentGuard(key: string, rec: Record<string, unknown>): Promise<void> {
    if (key !== 'invoices') return;
    // 999997: a payment-milestone/IPC tranche is validated and emitted to the Outbox
    // while its Settings switch is on (off: inert); a refusal rolls the save back.
    await this.finance.assertPaymentMilestoneLink(rec);
    const d = (rec.data ?? {}) as Record<string, unknown>;
    if (d.invoice_state !== 'Paid') return;
    await this.finance.assertPaymentAllowed(typeof d.procurement_record_id === 'string' ? d.procurement_record_id : null);
  }

  private async loadWorkOrderSettings(): Promise<WorkOrderSettings> {
    const rows = await this.db.tx.$queryRaw<{ rules: unknown }[]>(Prisma.sql`
      SELECT rules FROM register_definitions WHERE register_key = 'corrective_work_orders'`);
    return workOrderSettings(rows[0]?.rules);
  }

  /**
   * ISDP-02 (8102): `sla_due_date` is derived from `reported_date` + the
   * priority `sla_hours` policy and stored on the record at create and at
   * every update, so the expiry radar always reads the policy date. On a
   * partial update the derivation reads the merged record (stored values
   * under the patch), and only the derived date is added to the patch.
   */
  private async workOrderData(
    key: string,
    data: Record<string, unknown>,
    existing?: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    if (key !== 'corrective_work_orders') return data;
    const derived = withSlaDueDate(await this.loadWorkOrderSettings(), { ...(existing ?? {}), ...data });
    return derived.sla_due_date && derived.sla_due_date !== data.sla_due_date
      ? { ...data, sla_due_date: derived.sla_due_date } : data;
  }

  /** ISDP-02/03 (8102): a field work order is refused while a gate fails (evidence, independent verifier, ESAR, subcontractor chain, contract/PR/PO/budget/payment); the save rolls back with the request. */
  private async workOrderGuard(key: string, rec: Record<string, unknown>): Promise<void> {
    if (key !== 'corrective_work_orders') return;
    const errors = workOrderErrors(await this.loadWorkOrderSettings(), (rec.data ?? {}) as Record<string, unknown>);
    if (errors.length) throw new ProblemException(422, 'validation_failed', {
      detail: `This work order cannot be saved yet: ${errors.join(', ')}.`,
      errors: errors.map((code) => ({ path: '/data', code, message: code })),
    });
  }

  /** ISDP-02/03: dashboard/report figures and the AI/Ask draft, read under the caller's own register view scope; neither writes. */
  async workOrderSummary(auth: AuthContext): Promise<Record<string, unknown>> {
    void auth; // region scope is read from the request context by requireRegions
    const def = await this.definition('corrective_work_orders');
    const regs = await this.access.requireRegions(def.module_key, 'view');
    const projs = await this.access.projects(def.module_key, 'view');
    const rows = await this.db.tx.$queryRaw<{ data: Record<string, unknown> }[]>(Prisma.sql`
      SELECT r.data FROM register_records r
       WHERE r.register_key = 'corrective_work_orders' AND r.is_current AND r.state <> 'voided'
         AND ${this.visibility(regs, projs)}`);
    const ruleRows = await this.db.tx.$queryRaw<{ rules: unknown }[]>(Prisma.sql`
      SELECT rules FROM register_definitions WHERE register_key = 'corrective_work_orders'`);
    return { ...workOrderSummary(rows.map((r) => r.data ?? {}), new Date().toISOString().slice(0, 10), workOrderSettings(ruleRows[0]?.rules)) };
  }

  async workOrderAiDraft(auth: AuthContext, id: string): Promise<Record<string, unknown>> {
    const { row } = await this.rowFor(auth, 'corrective_work_orders', id);
    const rows = await this.db.tx.$queryRaw<{ rules: unknown }[]>(Prisma.sql`
      SELECT rules FROM register_definitions WHERE register_key = 'corrective_work_orders'`);
    const settings = workOrderSettings(rows[0]?.rules);
    if (!settings.ai_draft_enabled) throw new ProblemException(403, 'action_forbidden', {
      detail: 'The work order AI draft is off in the register rules (work_orders.ai_draft_enabled).' });
    return workOrderAiDraft(settings, row.data ?? {}, new Date().toISOString().slice(0, 10));
  }

  // ------------------------------------------------------------------ catalogue
  /** The register of the path: it must exist and be enabled (404 otherwise) and the caller must be able to use its module (403). */
  private async definition(key: string): Promise<DefRow> {
    const rows = await this.db.tx.$queryRaw<DefRow[]>(Prisma.sql`
      SELECT register_key, name_en, name_ar, module_key, site_scoped, multiple_per_site, record_types, site_optional_types, rules, approval_levels, triage_enabled
      FROM register_definitions WHERE register_key = ${key} AND is_active AND enabled`);
    const d = rows[0];
    if (!d) throw problems.notFound('This register does not exist.');
    return d;
  }

  /**
   * 0.15.88: the companies a Procurement / GECOL / HLC record can name as its Contractor (record column external_party_id).
   * Read only: active companies with the scopes of their active contracts (NULL scopes = every scope). Needs `view` on one of the three registers.
   */
  async contractorCompanies(auth: AuthContext): Promise<{ items: { id: string; name: string; type: string; scopes: string[] | null }[] }> {
    const mods = await this.db.tx.$queryRaw<{ module_key: string }[]>(Prisma.sql`
      SELECT module_key FROM register_definitions WHERE register_key IN ('procurement', 'gecol', 'hlc') AND is_active AND enabled`);
    let ok = false;
    for (const m of mods) if (await this.access.hasGrant(auth, m.module_key, 'view')) { ok = true; break; }
    if (!ok) throw problems.forbidden('action_forbidden', 'You need view on Procurement, GECOL or HLC.');
    const rows = await this.db.tx.$queryRaw<{ id: string; name: string; type: string; scopes: string[] | null }[]>(Prisma.sql`
      SELECT p.id::text AS id, p.name, p.type::text AS type,
        CASE WHEN bool_or(c.scopes IS NULL) THEN NULL ELSE array_agg(DISTINCT s ORDER BY s) FILTER (WHERE s IS NOT NULL) END AS scopes
      FROM external_parties p
      JOIN external_party_contracts c ON c.party_id = p.id AND c.status = 'active' AND (c.end_date IS NULL OR c.end_date >= current_date)
      LEFT JOIN LATERAL unnest(c.scopes) AS s ON true
      WHERE p.is_active GROUP BY p.id, p.name, p.type ORDER BY p.name`);
    return { items: rows };
  }

  /**
   * PMO register unification, procurement group: procurement, warehouse,
   * contracts, companies, contractors, tenders and tools as one register
   * seen from two perspectives (PMO portfolio rollup, read only; PMIS
   * project/site records through the existing doors). Read only, no new
   * register or permission: a domain appears only when the caller already
   * holds `view` on its module. The response also classifies every active
   * register exactly once from its single definition and names the shared
   * dashboard/report scope; classification is descriptive only and creates
   * no collective ownership, second register or second source, and a
   * register is named only when its module may be viewed. Enforcement lives
   * in PmoReadOnlyGuard (writes) and in the PMO read scope below
   * (authorized projects only).
   */
  async perspectives(auth: AuthContext): Promise<{ items: unknown[]; classification: unknown[]; dashboard_report_scope: unknown[] }> {
    const granted = new Set<string>();
    const check = async (moduleKey: string) => {
      if (!granted.has(moduleKey) && await this.access.hasGrant(auth, moduleKey, 'view')) granted.add(moduleKey);
      return granted.has(moduleKey);
    };
    for (const d of REGISTER_PERSPECTIVE_DOMAINS) await check(d.module_key);
    // Classify EVERY active register from its one definition (no second register,
    // no per-project copy); a register is named only when its module may be viewed.
    const defs = await this.db.tx.$queryRaw<{ register_key: string; module_key: string; site_scoped: boolean; name_en: string | null; name_ar: string | null; rules: { owner_unit?: string } | null }[]>(Prisma.sql`
      SELECT register_key, module_key, site_scoped, name_en, name_ar, rules FROM register_definitions
      WHERE is_active AND enabled ORDER BY sort_order`);
    const classification = [];
    for (const c of classifyAllRegisters(defs)) {
      if (await check(c.module_key)) classification.push(c);
    }
    return {
      items: registerPerspectives(granted),
      classification,
      dashboard_report_scope: [dashboardReportScope('pmo'), dashboardReportScope('pmis')],
    };
  }

  /** The perspective of a read on a classified register; an unknown value is refused, never ignored. */
  private perspectiveParam(_key: string, value: unknown): Perspective | null {
    const p = perspectiveOf(value);
    if (p === 'invalid') throw problems.validation([{ path: '/perspective', code: 'invalid', message: 'perspective is pmo or pmis.' }]);
    return p; // every register is classified: both perspectives read the one source, project-scoped
  }

  /**
   * Perspective read scope: a site-scoped record reaches either perspective
   * only when its site belongs to a project the caller is a member of
   * (project_members); a System Admin reads the whole portfolio. Global
   * master records belong to no project and stay visible by module grant.
   * Applied to list, counts, search and direct-id reads alike, so an
   * unauthorized project's record does not leak by any of those paths.
   */
  private pmoProjectScope(auth: AuthContext, alias = 'r'): Prisma.Sql {
    if (auth.state.isAdmin) return Prisma.sql`true`;
    const a = Prisma.raw(alias);
    return Prisma.sql`(${a}.is_global OR EXISTS (
      SELECT 1 FROM sites ps JOIN project_members pm ON pm.project_id = ps.project_id AND pm.user_id = ${auth.user.id}::uuid
      WHERE ps.id = ${a}.site_id))`;
  }

  /** The one-project filter of the PMIS perspective (?project_id=): validated, never ignored. */
  private projectParam(value: unknown): string | null {
    const v = oneParam({ project_id: value } as Record<string, unknown>, 'project_id');
    if (v === undefined) return null;
    if (!uuidSchema.safeParse(v).success) throw problems.validation([{ path: '/project_id', code: 'invalid', message: 'project_id is a uuid.' }]);
    return v;
  }

  /**
   * One project only: a site-scoped record reaches the inside-project register
   * only when its site belongs to that project, so another project's record is
   * absent from the list, the counts, the search and the direct link alike.
   * Global master records belong to no project and stay visible by module
   * grant, exactly as in the PMO perspective. Combined with the perspective
   * membership scope above, naming a project the caller is not a member of
   * returns no site-scoped record at all (no leak, no revealing error).
   */
  private oneProjectScope(projectId: string, alias = 'r'): Prisma.Sql {
    const a = Prisma.raw(alias);
    return Prisma.sql`(${a}.is_global OR EXISTS (
      SELECT 1 FROM sites ps WHERE ps.id = ${a}.site_id AND ps.project_id = ${projectId}::uuid))`;
  }

  async list(auth: AuthContext): Promise<{ items: unknown[] }> {
    const defs = await this.db.tx.$queryRaw<DefRow[]>(Prisma.sql`
      SELECT register_key, name_en, name_ar, module_key, site_scoped, multiple_per_site, record_types, site_optional_types, rules, approval_levels, triage_enabled
      FROM register_definitions WHERE is_active AND enabled ORDER BY sort_order`);
    const items: unknown[] = [];
    // N-023: the rights of a module are asked once per module, not once per register (the answers do not change inside one call)
    const granted = new Map<string, boolean>();
    const regionsOf = new Map<string, number[] | null>();
    for (const d of defs) {
      if (!granted.has(d.module_key)) granted.set(d.module_key, await this.access.hasGrant(auth, d.module_key, 'view'));
      if (!granted.get(d.module_key)) continue;
      const fields = await this.fieldsOf(d.register_key);
      if (!regionsOf.has(d.module_key)) regionsOf.set(d.module_key, await this.access.regions(d.module_key, 'view'));
      const regs = regionsOf.get(d.module_key)!;
      const projs = await this.access.projects(d.module_key, 'view');
      // 0042: a register whose scopes have their own Matrix rows (Procurement, scope HLC) tells the caller which scopes they may enter
      const scopes = await this.db.tx.$queryRaw<{ s: string[] | null }[]>(Prisma.sql`SELECT reg_entry_scopes(${d.register_key}::text) AS s`);
      const cnt = await this.db.tx.$queryRaw<{ n: bigint }[]>(Prisma.sql`
        SELECT count(*) AS n FROM register_records r WHERE r.register_key = ${d.register_key} AND r.state <> 'voided'
          AND NOT EXISTS (SELECT 1 FROM register_records x WHERE x.entity_id = r.entity_id AND x.version_no > r.version_no)
          AND ${this.visibility(regs, projs)}`);
      items.push({
        register_key: d.register_key,
        name_en: d.name_en,
        name_ar: d.name_ar,
        module_key: d.module_key,
        site_scoped: d.site_scoped,
        multiple_per_site: d.multiple_per_site,
        record_types: d.record_types,
        site_optional_types: d.site_optional_types ?? [],
        site_link: !d.site_scoped ? 'none' : d.rules?.site_link === 'optional' ? 'optional' : 'required',
        approval_levels: d.approval_levels,
        fields,
        record_count: Number(cnt[0]?.n ?? 0),
        ...(scopes[0]?.s ? { entry_scopes: scopes[0].s } : {}),
        // 0054 (Q222): the permit types the caller may enter, with the streams they may choose (D220b); the database decides again on every write
        ...(d.register_key === 'permits_hse' ? { entry_permit_types: await this.entryPermitTypes() } : {}),
      });
    }
    return { items };
  }

  private async entryPermitTypes(): Promise<unknown[]> {
    const rows = await this.db.tx.$queryRaw<{ r: unknown[] | null }[]>(Prisma.sql`SELECT reg_entry_permit_types() AS r`);
    return rows[0]?.r ?? [];
  }

  /** 0057 (Q104): the lists of the catalogue, active values first (code, labels, groups) and every code ever used (for the `list_other` warning). */
  private async catalogues(codes: string[]): Promise<Map<string, CatalogueInfo>> {
    const out = new Map<string, CatalogueInfo>();
    if (codes.length === 0) return out;
    const cats = await this.db.tx.$queryRaw<{ code: string; status: string; critical: boolean; allow_other: boolean }[]>(Prisma.sql`
      SELECT code, status, critical, allow_other FROM list_catalogues WHERE code = ANY(${codes}::text[])`);
    const vals = await this.db.tx.$queryRaw<{ catalogue_code: string; code: string; label_en: string; label_ar: string | null; groups: string[]; is_active: boolean; colour: string | null; kind: string }[]>(Prisma.sql`
      SELECT catalogue_code, code, label_en, label_ar, groups, is_active, colour, kind FROM list_values WHERE catalogue_code = ANY(${codes}::text[]) ORDER BY sort_order, code COLLATE "C"`);
    for (const c of cats) {
      const mine = vals.filter((v) => v.catalogue_code === c.code);
      out.set(c.code, {
        ref: { code: c.code, status: c.status, critical: c.critical, allow_other: c.allow_other },
        options: mine.filter((v) => v.is_active).map((v) => ({ value: v.code, label_en: v.label_en, label_ar: v.label_ar, kind: v.kind, ...(v.groups.length ? { groups: v.groups } : {}), ...(v.colour ? { colour: v.colour } : {}) })),
        all: new Set(mine.map((v) => v.code)),
      });
    }
    return out;
  }

  /** The raw field rows of a register with the catalogues they read (cached for one request). */
  private async fieldRows(key: string): Promise<{ rows: FieldRow[]; cats: Map<string, CatalogueInfo> }> {
    const rows = await this.db.tx.$queryRaw<FieldRow[]>(Prisma.sql`
      SELECT rf.register_key, rf.code, rf.label_en, rf.label_ar, rf.field_type, rf.required, rf.derived, rf.options, rf.in_list, rf.section, rs.name_ar AS section_ar, rf.list_catalogue, rf.default_value, rf.prefill_from_last, rf.warn_duplicates, rf.applies_to_types, rf.deprecated_by
      FROM register_fields rf
      LEFT JOIN register_sections rs ON rs.register_key = rf.register_key AND rs.name_en = rf.section
      WHERE rf.register_key = ${key} AND rf.is_active ORDER BY rf.sort_order, rf.code COLLATE "C"`);
    const codes = new Set<string>();
    for (const f of rows) {
      if (f.list_catalogue) codes.add(f.list_catalogue);
      for (const c of childColumns(f)) if (c.list_catalogue) codes.add(c.list_catalogue);
    }
    return { rows, cats: await this.catalogues([...codes]) };
  }

  private async fieldsOf(key: string): Promise<unknown[]> {
    const { rows, cats } = await this.fieldRows(key);
    let permitTypes: string[] | null = null;
    const out: unknown[] = [];
    const lockedCols = new Set((await this.db.tx.$queryRaw<{ field_code: string }[]>(Prisma.sql`SELECT field_code FROM register_column_locks WHERE register_key = ${key} AND unlocked_at IS NULL`)).map((x) => x.field_code));
    for (const f of rows) {
      let options: { value: string; label_en: string; label_ar?: string | null; colour?: string | null; kind?: string }[] | undefined;
      const cat = f.list_catalogue ? cats.get(f.list_catalogue) : undefined;
      // the permit streams (0054, Q220) keep their names even when the list catalogue (0057) holds only the codes
      const labels = key === 'permits_hse' && f.code === 'permit_stream' ? PERMIT_STREAMS : undefined;
      if (cat) options = cat.options.map((o) => (labels?.[o.value] ? { ...o, ...labels[o.value] } : o));
      else if (Array.isArray(f.options)) {
        options = (f.options as string[]).map((v) => (labels?.[v] ? { value: v, ...labels[v] } : { value: v, label_en: v }));
      }
      else if (f.options && typeof f.options === 'object' && (f.options as { source?: string }).source === 'permit_types') {
        permitTypes ??= (await this.db.tx.$queryRaw<{ code: string }[]>(Prisma.sql`SELECT code FROM permit_types WHERE is_active ORDER BY sort_order`)).map((r) => r.code);
        options = permitTypes.map((v) => ({ value: v, label_en: v }));
      }
      const multiple = f.field_type === 'list_code' && (f.options as { multiple?: boolean } | null)?.multiple === true;
      out.push({
        code: f.code,
        label_en: f.label_en,
        label_ar: f.label_ar,
        type: f.field_type === 'external_team' ? 'text' : f.field_type === 'list_code' ? (multiple ? 'multi_list' : 'list') : f.field_type,
        required: f.required,
        read_only: f.derived,
        ...(f.field_type === 'text' && (f.options as { format?: string } | null)?.format === 'scan' ? { scan: true } : {}),
        locked: lockedCols.has(f.code),
        in_list: f.in_list,
        is_custom: false,
        ...(f.section ? { section: f.section } : {}),
        ...(f.section_ar ? { section_ar: f.section_ar } : {}),
        ...(f.default_value !== null && f.default_value !== undefined ? { default_value: f.default_value } : {}),
        ...(f.prefill_from_last ? { prefill_from_last: true } : {}),
        ...(f.warn_duplicates ? { warn_duplicates: true } : {}),
        ...(f.applies_to_types?.length ? { record_types: f.applies_to_types } : {}),
        ...(f.deprecated_by ? { deprecated_by: f.deprecated_by } : {}),
        ...(options ? { options } : {}),
        ...(cat ? { list: cat.ref } : {}),
        ...(f.field_type === 'child_list'
          ? {
              columns: childColumns(f).map((c) => {
                const cc = c.list_catalogue ? cats.get(c.list_catalogue) : undefined;
                return {
                  code: c.code, label_en: c.label_en ?? c.code, label_ar: c.label_ar ?? null, type: c.type === 'list_code' ? 'list' : c.type, required: c.required === true,
                  ...(cc ? { list: cc.ref, options: cc.options } : {}),
                };
              }),
            }
          : {}),
      });
    }
    const entity = FIELD_ENTITY[key];
    if (entity) {
      const custom = await this.db.tx.$queryRaw<{ code: string; label_en: string; label_ar: string | null; data_type: string; required: boolean; in_list_filters: boolean }[]>(Prisma.sql`
        SELECT code, label_en, label_ar, data_type::text AS data_type, required, in_list_filters FROM field_definitions
        WHERE entity_type = ${entity}::"FieldEntityType" AND is_active AND task_code IS NULL ORDER BY sort_order, code`);
      for (const c of custom) out.push({ code: c.code, label_en: c.label_en, label_ar: c.label_ar, type: c.data_type, required: c.required, in_list: c.in_list_filters, is_custom: true });
    }
    return out;
  }

  // ------------------------------------------------------------------ reads
  private baseSelect(auth: AuthContext, where: Prisma.Sql, tail: Prisma.Sql = Prisma.empty): Prisma.Sql {
    const actor = auth.user.id;
    return Prisma.sql`
      SELECT r.id::text AS id, r.entity_id::text AS entity_id, r.version_no, r.supersedes_id::text AS supersedes_id, r.is_current, r.register_key, r.record_type,
        r.site_id::text AS site_id, s.site_code, r.region_id, r.state, r.current_level, r.levels_required, reg_levels(r.id) AS n_levels,
        r.ball_in_court_user_id::text AS pinned, reg_data_for(r.id, r.register_key, r.record_type, r.entity_id, r.data) AS data, r.custom, r.external_party_id::text AS external_party_id, r.return_count, r.last_return_note,
        r.self_approval, r.historical_direct_approved, r.task_id::text AS task_id, td.code AS task_code, r.created_by::text AS created_by, r.created_at, r.updated_at, r.approved_at,
        r.approved_by::text AS approved_by, r.source, r.version,
        k.kind, k.cell_id::text AS cell_id, k.rule::text AS rule, k.has_holder, k.is_holder, k.votes_needed, k.votes_done,
        reg_is_eligible(r.id, 'entry', ${actor}::uuid) AS entry_holder,
        r.triage_state, r.triage_note, r.triage_by::text AS triage_by, r.triage_at, r.triage_duplicate_of::text AS triage_duplicate_of,
        CASE WHEN r.triage_state IN ('pending', 'deferred') THEN reg_is_eligible(r.id, 'approve', ${actor}::uuid) END AS triage_holder,
        CASE WHEN r.triage_state IN ('pending', 'deferred') THEN reg_has_holder(r.id, 'approve') END AS triage_has_holder,
        CASE WHEN r.ball_in_court_user_id IS NOT NULL AND r.state = 'entry' THEN reg_is_eligible(r.id, 'entry', r.ball_in_court_user_id) END AS pin_holds,
        -- F2 (0.15.30): the ball at the current level since the level opened, in working days (the default calendar; registers have no SLA rule)
        CASE WHEN r.state IN ('entry', 'in_review', 'in_approval') THEN coalesce(r.level_opened_at, r.submitted_at, r.updated_at) END AS ball_since,
        CASE WHEN r.state IN ('entry', 'in_review', 'in_approval') THEN cal_workdays_between(cal_local_date(coalesce(r.level_opened_at, r.submitted_at, r.updated_at)), cal_today()) END AS ball_held_wd,
        reg_warnings(r.id) AS warnings,
        CASE WHEN r.register_key = 'hlc' THEN hlc_pr_view(r.id) END AS purchase_requests,
        EXISTS (SELECT 1 FROM register_records o WHERE o.entity_id = r.entity_id AND o.state IN ('entry', 'in_review', 'in_approval')) AS has_open,
        (SELECT ro.id::text FROM register_records ro WHERE ro.entity_id = r.recurrence_of_entity_id AND ro.is_current LIMIT 1) AS recurrence_of_id,
        (SELECT ro.state FROM register_records ro WHERE ro.entity_id = r.recurrence_of_entity_id AND ro.is_current LIMIT 1) AS recurrence_of_state,
        EXISTS (SELECT 1 FROM entity_locks rl WHERE rl.target_kind = 'register_record' AND rl.target_id = r.id AND rl.unlocked_at IS NULL) AS locked,
        ${Prisma.raw(TS_TEXT('r.created_at'))} AS ts
      FROM register_records r
      LEFT JOIN sites s ON s.id = r.site_id
      LEFT JOIN task_instances ti ON ti.id = r.task_id
      LEFT JOIN task_definitions td ON td.id = ti.task_def_id
      LEFT JOIN LATERAL (
        SELECT x.kind, reg_cell(r.id, x.kind) AS cell_id, reg_rule(r.id, x.kind) AS rule, reg_has_holder(r.id, x.kind) AS has_holder,
          reg_is_eligible(r.id, x.kind, ${actor}::uuid) AS is_holder,
          (SELECT count(*) FROM register_level_voters v WHERE v.record_id = r.id AND v.level = r.current_level AND v.round = r.level_round) AS votes_needed,
          (SELECT count(*) FROM register_level_voters v WHERE v.record_id = r.id AND v.level = r.current_level AND v.round = r.level_round AND v.voted_at IS NOT NULL) AS votes_done
        FROM (SELECT CASE WHEN r.state IN ('entry', 'in_review', 'in_approval') THEN wf_kind(reg_levels(r.id), greatest(r.current_level, 1)) END AS kind) x
        WHERE x.kind IS NOT NULL
      ) k ON true
      WHERE ${where}
      ${tail}`;
  }

  /**
   * Rows visible to the caller in the module of the register (404 for others): region scope
   * AND project scope (12312). A record whose site belongs to a project outside the caller's
   * (module, view) project filter is absent from list, counts, search, export and detail
   * alike; a record with no site or a site with no project is global and stays visible.
   * projs = null is System Admin only; [] excludes every project-scoped record.
   */
  /** Project clause for a register-record alias (12312): global records stay visible, an excluded project is absent. */
  private projectReach(alias: string, projs: string[] | null): Prisma.Sql {
    if (projs === null) return Prisma.sql`true`;
    const a = Prisma.raw(alias);
    return Prisma.sql`(${a}.site_id IS NULL OR NOT EXISTS (SELECT 1 FROM sites ps WHERE ps.id = ${a}.site_id AND ps.project_id IS NOT NULL AND ps.project_id <> ALL(${projs}::uuid[])))`;
  }

  private visibility(regs: number[] | null, projs: string[] | null = null): Prisma.Sql {
    const region = regs === null ? Prisma.sql`true` : Prisma.sql`(r.is_global OR r.region_id = ANY(${regs}::int[]))`;
    if (projs === null) return region;
    return Prisma.sql`(${region} AND ${this.projectReach('r', projs)})`;
  }

  /**
   * The one record door. Reads pass action 'view'; every write passes its own action
   * (create/edit/approve/delete/administer), so the project scope of the WRITE right --
   * not view alone -- decides: a person who may view project B but edit only project A
   * gets 404 on a B write, never a 403 that reveals the record. Region visibility stays
   * the view rule; the database doors still decide holder, state and version again.
   * A perspective read (PMO/PMIS, procurement group) adds its project-membership /
   * one-project scope on top of both doors; writes never carry a perspective.
   */
  private async rowFor(auth: AuthContext, key: string, id: string, action: DbAction = 'view', perspective?: Perspective | null, projectId?: string | null): Promise<{ row: RecordRow; def: DefRow }> {
    const def = await this.definition(key);
    const regs = await this.access.requireRegions(def.module_key, 'view');
    const projs = await this.access.projects(def.module_key, 'view');
    const writeProjs = action === 'view' ? projs : await this.access.projects(def.module_key, action);
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    const scope = Prisma.sql`${perspective ? Prisma.sql` AND ${this.pmoProjectScope(auth)}` : Prisma.empty}${projectId ? Prisma.sql` AND ${this.oneProjectScope(projectId)}` : Prisma.empty}`;
    const rows = await this.db.tx.$queryRaw<RecordRow[]>(this.baseSelect(auth, Prisma.sql`r.id = ${id}::uuid AND r.register_key = ${key} AND ${this.visibility(regs, projs)} AND ${this.visibility(null, writeProjs)}${scope}`));
    const row = rows[0];
    if (!row) throw problems.notFound('The record does not exist or is not visible to you.');
    return { row, def };
  }

  /**
   * G3-2 (0.15.10183, carried into C3-4 by package I): the WHERE conditions of the register list, shared by the list and the totals endpoint so the two can never disagree about which
   * rows count: the register scope (register key, region visibility, latest-version-only) plus the caller's filters (site, region, state, record type,
   * triage, entity, site search, saved-view tree). `conds` is the full filter (the filtered count); `scope` is the base scope (the total count);
   * `search` is the parsed site search (the list's pasted found/not-found). `latest` false keeps every version (the list's all_versions/entity case);
   * the totals endpoint always totals the latest version of each record.
   */
  private async recordConds(auth: AuthContext, key: string, q: Record<string, unknown>, regs: number[] | null, projs: string[] | null, opts: { latest: boolean }): Promise<{ conds: Prisma.Sql[]; scope: Prisma.Sql[]; search: ReturnType<typeof parseSiteSearch>; perspective: Perspective | null; projectId: string | null }> {
    const perspective = this.perspectiveParam(key, oneParam(q, 'perspective'));
    const projectId = this.projectParam(oneParam(q, 'project_id'));
    const conds: Prisma.Sql[] = [Prisma.sql`r.register_key = ${key}`, this.visibility(regs, projs)];
    if (perspective) conds.push(this.pmoProjectScope(auth));
    if (projectId) conds.push(this.oneProjectScope(projectId));
    const site = oneParam(q, 'site_id');
    if (site !== undefined) {
      if (!uuidSchema.safeParse(site).success) throw problems.validation([{ path: '/site_id', code: 'invalid', message: 'site_id is a uuid.' }]);
      conds.push(Prisma.sql`r.site_id = ${site}::uuid`);
    }
    const region = oneParam(q, 'region_id');
    if (region !== undefined) {
      if (!/^[0-9]{1,2}$/.test(region)) throw problems.validation([{ path: '/region_id', code: 'invalid', message: 'region_id is a number.' }]);
      conds.push(Prisma.sql`r.region_id = ${Number(region)}::int`);
    }
    const state = oneParam(q, 'state');
    if (state !== undefined) {
      if (!STATES.includes(state)) throw problems.validation([{ path: '/state', code: 'invalid', message: `state is one of ${STATES.join(', ')}.` }]);
      conds.push(Prisma.sql`r.state = ${state}`);
    }
    const rtype = oneParam(q, 'record_type');
    if (rtype !== undefined) conds.push(Prisma.sql`r.record_type = ${rtype}`);
    const triage = oneParam(q, 'triage');
    if (triage !== undefined) {
      if (!TRIAGE_STATES.includes(triage)) throw problems.validation([{ path: '/triage', code: 'invalid', message: `triage is one of ${TRIAGE_STATES.join(', ')}.` }]);
      conds.push(Prisma.sql`r.triage_state = ${triage}`);
    }
    const entity = oneParam(q, 'entity_id');
    if (entity !== undefined) {
      if (!uuidSchema.safeParse(entity).success) throw problems.validation([{ path: '/entity_id', code: 'invalid', message: 'entity_id is a uuid.' }]);
      conds.push(Prisma.sql`r.entity_id = ${entity}::uuid`);
    }
    // W8 item 5 (0.15.68): one token = contains on the Site ID and the record's values; a pasted list = each Site ID or Site Owner ID exactly
    const search = parseSiteSearch(oneParam(q, 'q'));
    if (search.kind === 'contains') conds.push(Prisma.sql`(s.site_code ILIKE ${likePattern(search.text)} OR reg_data_for(r.id, r.register_key, r.record_type, r.entity_id, r.data)::text ILIKE ${likePattern(search.text)})`);
    else if (search.kind === 'list') conds.push(Prisma.sql`(upper(s.site_code) = ANY(${search.codes}::text[]) OR upper(s.owner_site_id) = ANY(${search.codes}::text[]))`);
    // the screen: the latest version of each record of the register the caller may see (W8 item 6: the total counts these)
    const scope: Prisma.Sql[] = [Prisma.sql`r.register_key = ${key}`, this.visibility(regs, projs)];
    if (perspective) scope.push(this.pmoProjectScope(auth));
    if (projectId) scope.push(this.oneProjectScope(projectId));
    if (opts.latest) {
      const latest = Prisma.sql`NOT EXISTS (SELECT 1 FROM register_records n WHERE n.entity_id = r.entity_id AND n.version_no > r.version_no)`;
      conds.push(latest);
      scope.push(latest);
    }
    // F3 (0.15.31): the AND/OR filter of a saved view, compiled on the server against the register's whitelist; the visibility above stays
    const adv = await this.filters.fromQuery(`register-${key}`, q);
    if (adv) conds.push(adv);
    return { conds, scope, search, perspective, projectId };
  }

  async listRecords(auth: AuthContext, key: string, q: Record<string, unknown>): Promise<{ items: unknown[]; page: { limit: number; next_cursor: string | null }; counts: { total: number; filtered: number }; search?: PastedSearchDto }> {
    const def = await this.definition(key);
    const regs = await this.access.requireRegions(def.module_key, 'view');
    const projs = await this.access.projects(def.module_key, 'view');
    const limit = parseLimit(oneParam(q, 'limit'));
    const cursor = decodeCursor(oneParam(q, 'cursor'), 2);
    const { conds, scope, search, perspective, projectId } = await this.recordConds(auth, key, q, regs, projs, { latest: oneParam(q, 'all_versions') !== 'true' && oneParam(q, 'entity_id') === undefined });
    // W8 item 6 (0.15.68): the counts, read with the caller's rights (the visibility above and row security), before the cursor narrows the rows.
    // D62: one pass over the register for both numbers (it used to be two full count(*) queries)
    const REGISTER_JOINS = Prisma.sql`FROM register_records r LEFT JOIN sites s ON s.id = r.site_id LEFT JOIN task_instances ti ON ti.id = r.task_id LEFT JOIN task_definitions td ON td.id = ti.task_def_id`;
    const cn = (await this.db.tx.$queryRaw<{ total: bigint; filtered: bigint }[]>(Prisma.sql`
      SELECT count(*) FILTER (WHERE ${Prisma.join(scope, ' AND ')}) AS total, count(*) FILTER (WHERE ${Prisma.join(conds, ' AND ')}) AS filtered
      ${REGISTER_JOINS} WHERE r.register_key = ${key} AND ${this.visibility(regs, projs)}`))[0];
    const counts = { total: Number(cn?.total ?? 0), filtered: Number(cn?.filtered ?? 0) };
    // found / not found: sites in the register's regions AND in the caller's Sites view regions (never a region where the caller cannot see sites)
    // Found/not-found answers under the register's project scope too (12312): a pasted
    // site of an excluded project is "not found" here, never confirmed to exist. A
    // perspective / one-project read answers no pasted search at all (procurement group).
    const pastedScope = projs === null ? siteScope(regs, await this.access.regions('sites', 'view'))
      : Prisma.sql`${siteScope(regs, await this.access.regions('sites', 'view'))} AND (s.project_id IS NULL OR s.project_id = ANY(${projs}::uuid[]))`;
    const pasted = search.kind === 'list' && perspective === null && projectId === null ? await pastedSearchResult(this.db.tx, search, pastedScope) : undefined;
    if (cursor) conds.push(Prisma.sql`(r.created_at, r.id) < (${cursor[0] as string}::timestamptz, ${cursor[1] as string}::uuid)`);
    // D62: choose the page first (ids only, same filter, same sort), then compute the per-row workflow functions for those rows alone (the same pattern as GET /users, #408)
    const ids = await this.db.tx.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT r.id::text AS id ${REGISTER_JOINS} WHERE ${Prisma.join(conds, ' AND ')} ORDER BY r.created_at DESC, r.id DESC LIMIT ${limit + 1}`);
    const rows = ids.length
      ? await this.db.tx.$queryRaw<RecordRow[]>(
        this.baseSelect(auth, Prisma.sql`r.id = ANY(${ids.map((x) => x.id)}::uuid[])`, Prisma.sql`ORDER BY r.created_at DESC, r.id DESC`))
      : [];
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    return { items: await this.dtos(auth, page, perspective), page: { limit, next_cursor: rows.length > limit && last ? encodeCursor([last.ts, last.id]) : null }, counts, ...(pasted ? { search: pasted } : {}) };
  }

  /**
   * G3-2 (0.15.10183, carried into C3-4 by package I): the totals of the numeric columns of a register, computed server-side over the permitted, filtered, latest-version records — the
   * same rows the list shows (recordConds), so a totals row can never disagree with the page. No new permission: the caller needs `view` on the
   * register's module (requireRegions); a record in a region the caller cannot see is not counted. All five functions (count/sum/avg/min/max) come from
   * one SQL pass per column; `count` counts filled numeric values only, an empty or non-numeric cell is skipped, `sum` of no values is 0, avg/min/max
   * of no values are null. Derived columns are refused (their values are not stored); currency and percentage columns are totalled like numbers (the
   * total is formatted per type on the web). At most 20 columns; without `columns` every numeric non-derived column is totalled, in field order.
   */
  async recordTotals(auth: AuthContext, key: string, q: Record<string, unknown>): Promise<{
    key: string; filtered: number;
    columns: { code: string; count: number; sum: number; avg: number | null; min: number | null; max: number | null }[];
  }> {
    const def = await this.definition(key);
    const regions = await this.access.requireRegions(def.module_key, 'view');
    const projs = await this.access.projects(def.module_key, 'view');
    const { rows: fields } = await this.fieldRows(key);
    const numeric = fields.filter((f) => !f.derived && (f.field_type === 'number' || f.field_type === 'currency' || f.field_type === 'percentage'));
    const MAX_TOTALS_COLUMNS = 20;
    let codes: string[];
    const raw = oneParam(q, 'columns');
    if (raw !== undefined) {
      codes = raw.split(',').map((c) => c.trim()).filter(Boolean);
      if (codes.length > MAX_TOTALS_COLUMNS) throw problems.validation([{ path: '/columns', code: 'too_many_columns', message: `At most ${MAX_TOTALS_COLUMNS} totals columns.` }]);
      const seen = new Set<string>();
      for (const code of codes) {
        if (seen.has(code)) throw problems.validation([{ path: '/columns', code: 'duplicate_column', message: `Column ${code} is listed twice.` }]);
        seen.add(code);
        const field = fields.find((f) => f.code === code);
        if (!field) throw problems.validation([{ path: '/columns', code: 'unknown_column', message: `Unknown column ${code}.` }]);
        if (field.derived) throw problems.validation([{ path: '/columns', code: 'derived_column', message: `Column ${code} is derived and has no stored value to total.` }]);
        if (!numeric.some((f) => f.code === code)) throw problems.validation([{ path: '/columns', code: 'not_numeric', message: `Column ${code} is not numeric.` }]);
      }
    } else {
      codes = numeric.slice(0, MAX_TOTALS_COLUMNS).map((f) => f.code);
    }
    const { conds } = await this.recordConds(auth, key, q, regions, projs, { latest: true });
    const where = Prisma.sql`${Prisma.join(conds, ' AND ')}`;
    const REGISTER_JOINS = Prisma.sql`FROM register_records r LEFT JOIN sites s ON s.id = r.site_id LEFT JOIN task_instances ti ON ti.id = r.task_id LEFT JOIN task_definitions td ON td.id = ti.task_def_id`;
    const cnt = await this.db.tx.$queryRaw<{ c: bigint }[]>(Prisma.sql`
      SELECT count(*) AS c ${REGISTER_JOINS} WHERE ${where}`);
    const filtered = Number(cnt[0]?.c ?? 0);
    if (!codes.length) return { key, filtered, columns: [] };
    const branches = codes.map((code) => Prisma.sql`
      (SELECT ${code} AS code,
              count(*) FILTER (WHERE num IS NOT NULL)::int AS "count",
              COALESCE(sum(num), 0)::text AS sum, avg(num)::text AS avg, min(num)::text AS min, max(num)::text AS max
         FROM (SELECT CASE WHEN r.data ->> ${code} ~ '^-?[0-9]+([.][0-9]+)?$' THEN (r.data ->> ${code})::numeric END AS num
                 ${REGISTER_JOINS} WHERE ${where}) t)`);
    const rows = await this.db.tx.$queryRaw<{ code: string; count: number; sum: string; avg: string | null; min: string | null; max: string | null }[]>(
      Prisma.join(branches, ' UNION ALL '));
    const byCode = new Map(rows.map((r) => [r.code, r]));
    return {
      key, filtered,
      columns: codes.map((code) => {
        const r = byCode.get(code)!;
        return { code, count: r.count, sum: Number(r.sum), avg: r.avg === null ? null : Number(r.avg), min: r.min === null ? null : Number(r.min), max: r.max === null ? null : Number(r.max) };
      }),
    };
  }

  async get(auth: AuthContext, key: string, id: string, info?: TransitionInfo, perspectiveValue?: unknown, projectValue?: unknown): Promise<Record<string, unknown>> {
    const perspective = this.perspectiveParam(key, perspectiveValue);
    const { row } = await this.rowFor(auth, key, id, 'view', perspective, this.projectParam(projectValue));
    const [dto] = await this.dtos(auth, [row], perspective);
    if (!dto) throw problems.notFound();
    if (info) dto.last_transition = info;
    return dto;
  }

  async versions(auth: AuthContext, key: string, id: string, perspectiveValue?: unknown, projectValue?: unknown): Promise<{ items: unknown[] }> {
    const perspective = this.perspectiveParam(key, perspectiveValue);
    const projectId = this.projectParam(projectValue);
    const { row, def } = await this.rowFor(auth, key, id, 'view', perspective, projectId);
    const regs = await this.access.requireRegions(def.module_key, 'view');
    const projs = await this.access.projects(def.module_key, 'view');
    const scope = Prisma.sql`${perspective ? Prisma.sql` AND ${this.pmoProjectScope(auth)}` : Prisma.empty}${projectId ? Prisma.sql` AND ${this.oneProjectScope(projectId)}` : Prisma.empty}`;
    const rows = await this.db.tx.$queryRaw<RecordRow[]>(
      this.baseSelect(auth, Prisma.sql`r.entity_id = ${row.entity_id}::uuid AND ${this.visibility(regs, projs)}${scope}`, Prisma.sql`ORDER BY r.version_no DESC`));
    return { items: await this.dtos(auth, rows, perspective) };
  }

  async history(auth: AuthContext, key: string, id: string, q: Record<string, unknown>): Promise<{ items: unknown[]; page: { limit: number; next_cursor: string | null } }> {
    const { row } = await this.rowFor(auth, key, id, 'view', this.perspectiveParam(key, oneParam(q, 'perspective')), this.projectParam(oneParam(q, 'project_id')));
    const { limit, after } = historyPageQuery(q);
    const rows = await this.db.tx.$queryRaw<
      { id: string; level: number; action: string; acted_by: string | null; note: string | null; before_state: string | null; after_state: string | null; self_approval: boolean; stepup_verified: boolean; batch_row_id: string | null; previous_path: boolean; created_at: Date; ts: string }[]
    >(Prisma.sql`
      SELECT w.id::text AS id, w.level, w.action, w.acted_by::text AS acted_by, w.note, w.before_state, w.after_state, w.self_approval, w.stepup_verified,
        w.batch_row_id::text AS batch_row_id, w.created_at, ${Prisma.raw(TS_TEXT('w.created_at'))} AS ts,
        EXISTS (SELECT 1 FROM levels_conversions c WHERE c.entity_type = 'register_record' AND c.entity_id = w.record_id AND c.levels_before = 3
                AND w.level >= 2 AND w.created_at <= c.converted_at) AS previous_path
      FROM register_steps w WHERE w.record_id = ${row.id}::uuid ${after} ORDER BY w.created_at, w.id LIMIT ${limit + 1}`);
    return historyPage(this.view, rows, limit, false);
  }

  // ------------------------------------------------------------------ DTOs
  private async dtos(auth: AuthContext, rows: RecordRow[], perspective: Perspective | null = null): Promise<Record<string, unknown>[]> {
    if (rows.length === 0) return [];
    const cells = [...new Set(rows.map((r) => r.cell_id).filter((x): x is string => !!x))];
    const userIds = [...new Set(rows.flatMap((r) => [r.pinned, r.created_by, r.approved_by, r.triage_by]).filter((x): x is string => !!x))];
    const partyIds = [...new Set(rows.map((r) => r.external_party_id).filter((x): x is string => !!x))];
    const assignees = cells.length
      ? await this.db.tx.$queryRaw<{ cell_id: string; kind: string; ref_id: string; label: string; employee_id: string | null; status: string | null; deleted: boolean | null }[]>(Prisma.sql`
          SELECT a.cell_id::text AS cell_id, a.kind::text AS kind, a.ref_id::text AS ref_id,
            coalesce(u.display_name, ro.name_en, g.name, '') AS label, u.employee_id, u.status::text AS status, (u.deleted_at IS NOT NULL) AS deleted
          FROM matrix_cell_assignees a
          LEFT JOIN users u ON a.kind = 'user' AND u.id = a.ref_id
          LEFT JOIN roles ro ON a.kind = 'role' AND ro.id = a.ref_id
          LEFT JOIN groups g ON a.kind = 'group' AND g.id = a.ref_id
          WHERE a.cell_id = ANY(${cells}::uuid[]) ORDER BY label, a.ref_id`)
      : [];
    const refs = await this.view.userRefs(userIds);
    const parties = partyIds.length
      ? await this.db.tx.$queryRaw<{ id: string; name: string; type: string }[]>(Prisma.sql`SELECT id::text AS id, name, type::text AS type FROM external_parties WHERE id = ANY(${partyIds}::uuid[])`)
      : [];
    // 0363: cross-register derive. The values a register shows from ANOTHER register (the setting derive.rules; GECOL and HLC contractor from Procurement are the seeded rules),
    // read through derive_values(): only the configured value of the matching source record, never the record. Computed on read, not stored, audited by the function.
    const derivedBy = new Map<string, Record<string, unknown>>();
    if (rows.length) {
      const dv = await this.db.tx.$queryRaw<{ j: Record<string, Record<string, unknown>> | null }[]>(Prisma.sql`SELECT derive_values(${rows.map((r) => r.id)}::uuid[]) AS j`);
      for (const [id, o] of Object.entries(dv[0]?.j ?? {})) derivedBy.set(id, o);
    }
    const byCell = new Map<string, MatrixAssigneeDto[]>();
    for (const a of assignees) {
      const dto: MatrixAssigneeDto = { kind: a.kind as MatrixAssigneeDto['kind'], ref_id: a.ref_id, label: a.label, employee_id: a.kind === 'user' ? (a.employee_id?.trim() ?? null) : null };
      if (a.kind === 'user') {
        dto.user_id = a.ref_id;
        dto.account_status = accountStatus(a.status, a.deleted);
      }
      byCell.set(a.cell_id, [...(byCell.get(a.cell_id) ?? []), dto]);
    }
    const defs = new Map<string, DefRow>();
    const grants = new Map<string, number[] | null>();
    const grant = async (module: string, action: DbAction): Promise<number[] | null> => {
      const k = `${module}:${action}`;
      if (!grants.has(k)) grants.set(k, await this.access.regions(module, action));
      return grants.get(k) as number[] | null;
    };
    const can = async (module: string, action: DbAction, region: number | null): Promise<boolean> => {
      const g = await grant(module, action);
      return g === null || (g.length > 0 && (region === null || g.includes(region)));
    };
    // Q234 (migration 0056): a Quality snag record and its QC snag are one work item; the record shows the snag's state (the snag is closed only by
    // the QC photo flow). An approved snag record without a snag could not be linked (no Stage / stream): it shows as needs_review.
    const snagRecs = rows.filter((r) => r.register_key === 'quality' && r.record_type === 'snag').map((r) => r.entity_id);
    const qcSnags = new Map(snagRecs.length
      ? (await this.db.tx.$queryRaw<{ entity_id: string; id: string; status: string; scope: string }[]>(Prisma.sql`
          SELECT register_entity_id::text AS entity_id, id::text AS id, status::text AS status, scope FROM snags WHERE register_entity_id = ANY(${snagRecs}::uuid[])`)).map((x) => [x.entity_id, x])
      : []);
    const QC_STATE: Record<string, string> = { open: 'open', fix_uploaded: 'fix_submitted', in_review: 'in_review', closed: 'closed', cancelled: 'cancelled' };
    // the evidence of the records of this page (read only): one grouped query over the mandatory document slots of their logical records
    const entityIds = [...new Set(rows.map((r) => r.entity_id))];
    const docRows = await this.db.tx.$queryRaw<{ entity_id: string; need: number; missing: number; rejected: number; pending: number; expired: number }[]>(Prisma.sql`
      SELECT ds.register_entity_id::text AS entity_id,
             count(*) FILTER (WHERE ds.status::text <> 'not_required')::int AS need,
             count(*) FILTER (WHERE ds.status::text = 'missing')::int AS missing,
             count(*) FILTER (WHERE ds.status::text = 'rejected')::int AS rejected,
             count(*) FILTER (WHERE ds.status::text IN ('uploaded', 'in_review'))::int AS pending,
             count(*) FILTER (WHERE ds.status::text NOT IN ('not_required', 'missing', 'rejected') AND ds.valid_to IS NOT NULL AND ds.valid_to < current_date)::int AS expired
      FROM document_slots ds JOIN document_types dt ON dt.id = ds.doc_type_id
      WHERE ds.register_entity_id = ANY(${entityIds}::uuid[]) AND dt.is_mandatory
      GROUP BY ds.register_entity_id`);
    const docsOf = new Map(docRows.map((d) => [d.entity_id, d]));
    // L10: the invoiced total of an order (derived, read only, never stored). Only a caller who already has Invoices view sees it, and only over the invoices of the regions that
    // view covers (the same visibility rule as the Invoices register); anyone else gets no field. No permission is added or changed.
    const orderRows = rows.filter((r) => r.register_key === 'procurement');
    const invoiced = new Map<string, number>();
    if (orderRows.length) {
      const invRegs = await this.access.regions('invoices', 'view');
      const invProjs = await this.access.projects('invoices', 'view');
      if (invRegs === null || invRegs.length > 0) {
        const keys = orderRows.flatMap((r) => [r.id, r.entity_id]);
        const sums = await this.db.tx.$queryRaw<{ k: string; total: string }[]>(Prisma.sql`
          SELECT r.data ->> 'procurement_record_id' AS k, sum(CASE WHEN r.data ->> 'amount' ~ '^-?[0-9]+([.][0-9]+)?$' THEN (r.data ->> 'amount')::numeric END)::text AS total
          FROM register_records r
          WHERE r.register_key = 'invoices' AND r.is_current AND r.state = 'approved' AND coalesce(r.data ->> 'invoice_state', '') <> 'Cancelled'
            AND r.data ->> 'procurement_record_id' = ANY(${keys}::text[]) AND ${this.visibility(invRegs, invProjs)}
          GROUP BY 1`);
        const byKey = new Map(sums.map((x) => [x.k, Number(x.total)]));
        for (const r of orderRows) {
          const t = invoicedTotalFor(byKey, r.id, r.entity_id);
          if (t !== null) invoiced.set(r.id, t);
        }
      }
    }
    // ENG-19 (0.15.4918): the band edges of the derived risk level come from the risk_matrix context of the shared thresholds store.
    const riskTh = rows.some((r) => r.register_key === 'risks')
      ? riskThresholdsOf((await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT rag_contexts_resolved() AS j`))[0]?.j)
      : RISK_DEFAULT;
    const out: Record<string, unknown>[] = [];
    for (const r of rows) {
      if (!defs.has(r.register_key)) defs.set(r.register_key, await this.definition(r.register_key));
      const module = (defs.get(r.register_key) as DefRow).module_key;
      const pinned = r.pinned ? refs.get(r.pinned) : undefined;
      const party = r.external_party_id ? parties.find((p) => p.id === r.external_party_id) : undefined;
      const dto: Record<string, unknown> = {
        id: r.id,
        entity_id: r.entity_id,
        version_no: r.version_no,
        supersedes_id: r.supersedes_id,
        is_current: r.is_current,
        register_key: r.register_key,
        record_type: r.record_type,
        site_id: r.site_id,
        site_code: r.site_code,
        region_id: r.region_id,
        state: r.state,
        current_level: r.current_level,
        levels_required: r.n_levels,
        data: r.register_key === 'risks' ? withRiskScore(r.data, riskTh) : invoiced.has(r.id) ? { ...r.data, invoiced_total: invoiced.get(r.id) } : r.data,
        custom: r.custom,
        return_count: r.return_count,
        last_return_note: r.last_return_note,
        self_approval: r.self_approval,
        historical_direct_approved: r.historical_direct_approved,
        source: r.source,
        created_at: r.created_at,
        updated_at: r.updated_at,
        approved_at: r.approved_at,
        version: r.version,
        warnings: Array.isArray(r.warnings) ? r.warnings : [],
      };
      if (r.triage_state) {
        dto.triage = {
          state: r.triage_state,
          note: r.triage_note,
          at: r.triage_at,
          duplicate_of: r.triage_duplicate_of,
          ...(r.triage_by && refs.get(r.triage_by) ? { by: refs.get(r.triage_by) } : {}),
        };
      }
      const dc = docsOf.get(r.entity_id);
      const dot = dc ? evidenceDot(dc) : undefined;
      if (dot) dto.docs = dot;
      if (r.task_id && r.task_code) dto.task = { id: r.task_id, task_code: r.task_code };
      if (r.recurrence_of_id) dto.recurrence_of = { id: r.recurrence_of_id, state: r.recurrence_of_state };
      if (r.register_key === 'quality' && r.record_type === 'snag') {
        const qs = qcSnags.get(r.entity_id);
        dto.qc_snag = qs ? { id: qs.id, state: QC_STATE[qs.status] ?? qs.status, scope: qs.scope, link: 'linked' }
          : { id: null, state: null, scope: null, link: r.state === 'approved' ? 'needs_review' : 'on_approval' };
      }
      // 0063 (Q150): the HLC purchase requests the record covers, and whether all are approved by HLC (C3)
      if (r.purchase_requests) dto.purchase_requests = r.purchase_requests;
      if (party) dto.external_party = party;
      const derived = derivedBy.get(r.id);
      if (derived) {
        dto.derived = derived;
        if (derived.procurement_contractor && (r.register_key === 'gecol' || r.register_key === 'hlc')) dto.procurement_contractor = derived.procurement_contractor;   // kept for the web screens of 0.15.90
      }
      if (r.created_by && refs.get(r.created_by)) dto.created_by = refs.get(r.created_by);
      if (r.approved_by && refs.get(r.approved_by)) dto.approved_by = refs.get(r.approved_by);
      if (r.kind) {
        dto.ball_in_court = {
          level: Math.max(r.current_level, 1),
          level_kind: r.kind,
          level_code: levelCode(r.kind),
          holders: r.cell_id ? (byCell.get(r.cell_id) ?? []) : [],
          rule: r.rule ?? 'any_one',
          no_eligible_holder: r.has_holder === false,
          since: r.ball_since ? r.ball_since.toISOString() : null,
          held_wd: r.ball_held_wd ?? null,
          ...(pinned ? { claimed_by: pinned } : {}),
          ...(r.rule === 'all_members' ? { votes_needed: Number(r.votes_needed ?? 0), votes_done: Number(r.votes_done ?? 0) } : {}),
        };
      }
      // allowed actions: a hint for the screen; the database decides again on every call
      const actions: string[] = [];
      const holds = r.is_holder === true || (auth.state.isAdmin && r.has_holder === false);
      const claimedByOther = r.pinned !== null && r.pinned !== auth.user.id;
      const active = OPEN_STATES.includes(r.state);
      if (active && holds && !claimedByOther) {
        if (r.kind === 'entry' && (await can(module, 'edit', r.region_id))) actions.push('edit', 'submit');
        if (r.kind === 'review' && (await can(module, 'view', r.region_id))) actions.push('review', 'reject');
        if (r.kind === 'approve' && (await can(module, 'approve', r.region_id))) actions.push('approve', 'reject');
        if (r.pinned === null && r.rule !== 'all_members') actions.push('claim');
      }
      if (active && r.pinned === auth.user.id) actions.push('release');
      // 0054 (Q221): a permit draft held by somebody who no longer holds L1 of its row is handed over (by that person) or taken over (by a qualified holder)
      if (r.register_key === 'permits_hse' && r.state === 'entry' && r.kind === 'entry') {
        const mine = (r.pinned ?? r.created_by) === auth.user.id;
        if ((!r.is_holder && mine && !(auth.state.isAdmin && r.has_holder === false)) || (r.is_holder && r.pinned !== null && r.pinned !== auth.user.id && r.pin_holds === false)) actions.push('transfer');
      }
      // 0340: intake triage (issues and change control while enabled): the L2 holders of the register's matrix row decide; the database decides again
      if (active && (r.triage_state === 'pending' || r.triage_state === 'deferred') && (r.triage_holder === true || (auth.state.isAdmin && r.triage_has_holder === false))) actions.push('triage');
      if (active && (await can(module, 'delete', r.region_id))) actions.push('void');
      if (r.state === 'approved' && r.is_current && !r.has_open && r.entry_holder && (await can(module, 'edit', r.region_id))) actions.push('new_version');
      // Q267: a System Admin cancels an approved Quality snag record entered by mistake (its QC snag is cancelled with it; a closed QC snag is history)
      if (auth.state.isAdmin && r.register_key === 'quality' && r.record_type === 'snag' && r.state === 'approved' && r.is_current && !r.has_open
        && qcSnags.get(r.entity_id)?.status !== 'closed') actions.push('cancel_snag');
      // B14 (F12): a failed QC or ITP inspection is re-inspected by whoever may create Quality records in its region (the create door decides again)
      if (r.register_key === 'quality' && (r.record_type === 'qc' || r.record_type === 'itp') && r.is_current && r.state === 'approved'
        && ['fail', 'rejected'].includes(String(r.data?.result ?? '').trim().toLowerCase()) && (await can(module, 'create', r.region_id))) actions.push('reinspect', 'raise_ncr');
      // 11990: an open NCR closes only through the CAPA closure door (evidence, passed retest, effectiveness, independent reviewer)
      if (r.register_key === 'quality' && r.record_type === 'ncr' && r.is_current && r.state !== 'voided'
        && !['closed', 'verified'].includes(String(r.data?.ncr_status ?? '').trim().toLowerCase()) && (await can(module, 'approve', r.region_id))) actions.push('close_capa');
      // 0103 (0.15.22): a locked record is read-only for everyone but a System Admin (the database decides again)
      dto.locked = r.locked === true;
      // PMO perspective: read only on the server (PmoReadOnlyGuard) and no write action is offered here either
      dto.allowed_actions = perspective === 'pmo' ? [] : dto.locked && !auth.state.isAdmin ? actions.filter((a) => !['edit', 'submit', 'void', 'new_version'].includes(a)) : actions;
      if (perspective === 'pmo') { dto.perspective = 'pmo'; dto.writes = false; }
      out.push(dto);
    }
    await this.attachRefs(out, perspective !== null);
    return out;
  }

  /**
   * B2: a warning (never an error) on a record whose flagged number column (register_fields.warn_duplicates, 8005) is also held by another current record of
   * the same register that the caller may see. One set-based query for the whole page. The message names the count only; the screens read the record list for the rest.
   */
  private async attachDuplicateWarnings(out: Record<string, unknown>[]): Promise<void> {
    const checks: { entity: string; register: string; field: string; value: string }[] = [];
    const warned = await this.warnedFields([...new Set(out.map((d) => d.register_key as string))]);
    for (const d of out) {
      const fields = warned.get(d.register_key as string);
      if (!fields || typeof d.entity_id !== 'string') continue;
      const data = (d.data ?? {}) as Record<string, unknown>;
      for (const field of fields) {
        const value = normaliseNumber(data[field]);
        if (value) checks.push({ entity: d.entity_id, register: d.register_key as string, field, value });
      }
    }
    if (!checks.length) return;
    // Duplicate counts pass the same project door as the list (12312), per register:
    // a duplicate held only in an excluded project contributes nothing to the count.
    const rows: { entity: string; field: string; n: number }[] = [];
    for (const register of [...new Set(checks.map((c) => c.register))]) {
      const mine = checks.filter((c) => c.register === register);
      const def = await this.definition(register).catch(() => null);
      const projs = def ? await this.access.projects(def.module_key, 'view') : [];
      rows.push(...await this.db.tx.$queryRaw<{ entity: string; field: string; n: number }[]>(Prisma.sql`
        SELECT c.entity::text AS entity, c.field, count(DISTINCT x.entity_id)::int AS n
        FROM unnest(${mine.map((c) => c.entity)}::uuid[], ${mine.map((c) => c.field)}::text[], ${mine.map((c) => c.value)}::text[]) AS c(entity, field, value)
        JOIN register_records x ON x.register_key = ${register} AND x.is_current AND x.state <> 'voided' AND x.entity_id <> c.entity
          AND lower(btrim(x.data ->> c.field)) = c.value AND app_region_read(x.is_global, x.region_id) AND ${this.projectReach('x', projs)}
        GROUP BY c.entity, c.field`));
    }
    for (const r of rows) {
      const d = out.find((x) => x.entity_id === r.entity);
      if (!d) continue;
      ((d.warnings ??= []) as unknown[]).push({ path: `/data/${r.field}`, code: 'duplicate_number', count: r.n, message: `Another record already has this number (${r.n}).` });
    }
  }

  /** 8005: the active text columns of the registers that are flagged to warn about a duplicate (Settings > Register columns), by register. */
  private async warnedFields(keys: string[]): Promise<Map<string, string[]>> {
    const m = new Map<string, string[]>();
    if (!keys.length) return m;
    const rows = await this.db.tx.$queryRaw<{ register_key: string; code: string }[]>(Prisma.sql`
      SELECT register_key, code FROM register_fields WHERE register_key = ANY(${keys}::text[]) AND warn_duplicates AND is_active AND field_type = 'text' ORDER BY sort_order, code COLLATE "C"`);
    for (const r of rows) m.set(r.register_key, [...(m.get(r.register_key) ?? []), r.code]);
    return m;
  }

  /**
   * GET /registers/{key}/duplicate-check?field=&value=&entity_id= : while typing, how many other records already hold this number (B2, warn only).
   * Architecture item 14: the count and the site codes follow the same
   * perspective / one-project scope as the list, counts, search and direct
   * read of the one register — a duplicate hint must never reveal another
   * project's record or site to a perspective reader.
   */
  async duplicateCheck(auth: AuthContext, key: string, q: Record<string, unknown>): Promise<{ field: string; count: number; sites: string[] }> {
    const perspective = this.perspectiveParam(key, oneParam(q, 'perspective'));
    const projectId = this.projectParam(oneParam(q, 'project_id'));
    const fields = (await this.warnedFields([key])).get(key);
    const field = oneParam(q, 'field');
    if (!fields || !field || !fields.includes(field)) throw problems.validation([{ path: '/field', code: 'invalid', message: 'This register and field are not checked for duplicate numbers.' }]);
    const def = await this.definition(key);
    await this.access.requireRegions(def.module_key, 'view');
    const projs = await this.access.projects(def.module_key, 'view');
    const value = normaliseNumber(oneParam(q, 'value'));
    const entity = oneParam(q, 'entity_id');
    if (entity && !uuidSchema.safeParse(entity).success) throw problems.validation([{ path: '/entity_id', code: 'invalid', message: 'entity_id is a uuid.' }]);
    if (!value) return { field, count: 0, sites: [] };
    const rows = await this.db.tx.$queryRaw<{ entity_id: string; site_code: string | null }[]>(Prisma.sql`
      SELECT DISTINCT ON (x.entity_id) x.entity_id::text AS entity_id, s.site_code
      FROM register_records x LEFT JOIN sites s ON s.id = x.site_id
      WHERE x.register_key = ${key} AND x.is_current AND x.state <> 'voided' AND lower(btrim(x.data ->> ${field})) = ${value}
        AND (${entity ?? null}::uuid IS NULL OR x.entity_id <> ${entity ?? null}::uuid) AND app_region_read(x.is_global, x.region_id)
        AND ${this.projectReach('x', projs)}
        ${perspective ? Prisma.sql`AND ${this.pmoProjectScope(auth, 'x')}` : Prisma.empty}
        ${projectId ? Prisma.sql`AND ${this.oneProjectScope(projectId, 'x')}` : Prisma.empty}
      ORDER BY x.entity_id LIMIT 50`);
    return { field, count: rows.length, sites: [...new Set(rows.map((r) => r.site_code).filter((c): c is string => !!c))].slice(0, 5) };
  }

  /**
   * 0057: the display data of the ids a record holds (people, sites, Warehouse items, files, tasks) and the `list_other` warning of a value that is not in its
   * list (accepted while the list allows another value, Q104).
   */
  private async attachRefs(out: Record<string, unknown>[], perspectiveScoped = false): Promise<void> {
    const meta = new Map<string, { rows: FieldRow[]; cats: Map<string, CatalogueInfo> }>();
    for (const d of out) if (!meta.has(d.register_key as string)) meta.set(d.register_key as string, await this.fieldRows(d.register_key as string));
    const ids = { users: new Set<string>(), sites: new Set<string>(), items: new Set<string>(), files: new Set<string>(), tasks: new Set<string>(), issues: new Set<string>(), risks: new Set<string>() };
    const add = (set: Set<string>, v: unknown) => { if (isUuid(v)) set.add(v.toLowerCase()); };
    for (const d of out) {
      const data = (d.data ?? {}) as Record<string, unknown>;
      const m = meta.get(d.register_key as string) as { rows: FieldRow[]; cats: Map<string, CatalogueInfo> };
      const warnings = (d.warnings as unknown[]) ?? [];
      for (const f of m.rows) {
        const v = data[f.code];
        if (v === undefined || v === null) continue;
        if (f.field_type === 'user') add(ids.users, v);
        else if (f.field_type === 'multi_user' && Array.isArray(v)) v.forEach((x) => add(ids.users, x));
        else if (f.field_type === 'multi_site' && Array.isArray(v)) v.forEach((x) => add(ids.sites, x));
        else if (f.field_type === 'warehouse_item') add(ids.items, v);
        else if (f.field_type === 'file') add(ids.files, v);
        else if (f.field_type === 'child_list' && Array.isArray(v)) {
          for (const row of v as Record<string, unknown>[]) for (const c of childColumns(f)) {
            if (c.type === 'user') add(ids.users, row[c.code]);
            if (c.type === 'task') add(ids.tasks, row[c.code]);
            if (c.type === 'issue') add(ids.issues, row[c.code]);
            if (c.type === 'risk') add(ids.risks, row[c.code]);
          }
        }
        const cat = f.list_catalogue ? m.cats.get(f.list_catalogue) : undefined;
        if (cat && cat.ref.allow_other) {
          for (const x of Array.isArray(v) ? v : [v]) {
            if (typeof x === 'string' && !cat.all.has(x)) {
              warnings.push({ path: `/data/${f.code}`, code: 'list_other', message: `"${x}" is not a value of the list ${cat.ref.code} (accepted while the list allows another value).` });
            }
          }
        }
      }
      d.warnings = warnings;
    }
    // a perspective read is project-scoped: the region-scoped duplicate count would hint at another project's record
    if (!perspectiveScoped) await this.attachDuplicateWarnings(out);
    // Linked issue/risk titles pass their own register project door (12312), not region alone.
    const issueProjs = ids.issues.size ? await this.access.projects('issues', 'view') : null;
    const riskProjs = ids.risks.size ? await this.access.projects('risks', 'view') : null;
    const refs = {
      users: ids.users.size ? await this.view.userRefs([...ids.users]) : new Map<string, UserRefDto>(),
      sites: ids.sites.size ? await this.db.tx.$queryRaw<{ id: string; site_code: string }[]>(Prisma.sql`SELECT id::text AS id, site_code FROM sites WHERE id = ANY(${[...ids.sites]}::uuid[])`) : [],
      items: ids.items.size ? await this.db.tx.$queryRaw<{ id: string; item_code: string; name: string; is_active: boolean }[]>(Prisma.sql`SELECT id::text AS id, item_code, name, is_active FROM warehouse_items WHERE id = ANY(${[...ids.items]}::uuid[])`) : [],
      // a file name is shown only for a file of a slot of the same logical record. LIB-1: a file field follows the latest version of its file (the
      // newest version of the same file_group_id that is neither superseded nor withdrawn); `latest` is that version's id, `name` its name
      files: ids.files.size ? await this.db.tx.$queryRaw<{ id: string; entity: string; name: string; latest: string }[]>(Prisma.sql`
        SELECT f.id::text AS id, s.register_entity_id::text AS entity, coalesce(l.original_name, f.original_name) AS name, coalesce(l.id, f.id)::text AS latest
        FROM document_files f JOIN document_slots s ON s.id = f.slot_id
        LEFT JOIN LATERAL (SELECT x.id, x.original_name FROM document_files x WHERE x.file_group_id = f.file_group_id AND x.superseded_by IS NULL AND x.withdrawn_at IS NULL
                           ORDER BY x.version DESC LIMIT 1) l ON true
        WHERE f.id = ANY(${[...ids.files]}::uuid[]) AND s.register_entity_id IS NOT NULL`) : [],
      tasks: ids.tasks.size ? await this.db.tx.$queryRaw<{ id: string; code: string }[]>(Prisma.sql`
        SELECT t.id::text AS id, td.code FROM task_instances t JOIN task_definitions td ON td.id = t.task_def_id WHERE t.id = ANY(${[...ids.tasks]}::uuid[])`) : [],
      issues: ids.issues.size ? await this.db.tx.$queryRaw<{ id: string; title: string }[]>(Prisma.sql`
        SELECT i.id::text AS id, i.title FROM (SELECT DISTINCT ON (r.entity_id) r.entity_id AS id, coalesce(r.data ->> 'pending_issue', '?') AS title FROM register_records r WHERE r.register_key = 'issues' AND r.state = 'approved' AND app_region_read(r.is_global, r.region_id) AND ${this.projectReach('r', issueProjs)} AND r.entity_id = ANY(${[...ids.issues]}::uuid[]) ORDER BY r.entity_id, r.version_no DESC) i`) : [],
      risks: ids.risks.size ? await this.db.tx.$queryRaw<{ id: string; risk_code: string }[]>(Prisma.sql`
        SELECT i.id::text AS id, i.risk_code FROM (SELECT DISTINCT ON (r.entity_id) r.entity_id AS id, r.data ->> 'risk_id' AS risk_code FROM register_records r WHERE r.register_key = 'risks' AND r.state = 'approved' AND app_region_read(r.is_global, r.region_id) AND ${this.projectReach('r', riskProjs)} AND r.entity_id = ANY(${[...ids.risks]}::uuid[]) ORDER BY r.entity_id, r.version_no DESC) i`) : [],
    };
    for (const d of out) {
      const data = JSON.stringify(d.data ?? {}).toLowerCase();
      const has = (id: string) => data.includes(id.toLowerCase());
      const r: Record<string, Record<string, unknown>> = {};
      const users = [...refs.users.entries()].filter(([id]) => has(id));
      if (users.length) r.users = Object.fromEntries(users.map(([id, u]) => [id, { display_name: u.display_name, employee_id: u.employee_id }]));
      const sites = refs.sites.filter((x) => has(x.id));
      if (sites.length) r.sites = Object.fromEntries(sites.map((x) => [x.id, x.site_code]));
      const items = refs.items.filter((x) => has(x.id));
      if (items.length) r.warehouse_items = Object.fromEntries(items.map((x) => [x.id, { item_code: x.item_code, name: x.name, is_active: x.is_active }]));
      const files = refs.files.filter((x) => has(x.id) && x.entity === d.entity_id);
      if (files.length) {
        r.files = Object.fromEntries(files.map((x) => [x.id, x.name]));
        const moved = files.filter((x) => x.latest !== x.id);
        if (moved.length) r.files_latest = Object.fromEntries(moved.map((x) => [x.id, x.latest]));
      }
      const tasks = refs.tasks.filter((x) => has(x.id));
      if (tasks.length) r.tasks = Object.fromEntries(tasks.map((x) => [x.id, x.code]));
      const issues = refs.issues.filter((x) => has(x.id));
      if (issues.length) r.issues = Object.fromEntries(issues.map((x) => [x.id, x.title]));
      const risks = refs.risks.filter((x) => has(x.id));
      if (risks.length) r.risks = Object.fromEntries(risks.map((x) => [x.id, x.risk_code]));
      if (Object.keys(r).length) d.refs = r;
    }
  }

  // ------------------------------------------------------------------ writes
  /** The database decides every transition; a savepoint keeps the request transaction usable after a refusal. */
  async call<T>(auth: AuthContext, sql: Prisma.Sql): Promise<T> {
    return this.dbCall.call<T>(auth, sql, async (id) => (await this.view.userRefs([id])).get(id));
  }

  /** 999711: a typed record may only carry fields of its record type (legacy untyped records keep every field).
   * A deprecated duplicate (deprecated_by names its single source) is exempt: its stored
   * value stays writable/readable for legacy records, the form hides it. */
  private async assertFieldTypes(key: string, recordType: string | null | undefined, data: Record<string, unknown> | undefined): Promise<void> {
    if (!recordType || !data) return;
    const rows = await this.db.tx.$queryRaw<{ code: string; applies_to_types: string[] }[]>(Prisma.sql`
      SELECT code, applies_to_types FROM register_fields
       WHERE register_key = ${key} AND is_active AND deprecated_by IS NULL AND cardinality(applies_to_types) > 0
         AND NOT (${recordType} = ANY (applies_to_types))`);
    const bad = rows.filter((r) => data[r.code] !== undefined && data[r.code] !== null && data[r.code] !== '');
    if (bad.length) throw problems.validation(bad.map((r) => ({
      path: `/data/${r.code}`, code: 'not_applicable',
      message: `Field ${r.code} belongs to record type(s) ${r.applies_to_types.join(', ')}, not ${recordType}.`,
    })));
  }

  async create(auth: AuthContext, key: string, rawBody: unknown): Promise<Record<string, unknown>> {
    const def = await this.definition(key);
    const body = parse(createSchema, rawBody);
    // Project door for the create right itself (12312): a new record on a site of a
    // project outside the caller's (module, create) scope answers 404, exactly like a
    // direct link; a site with no project (or no site) is global, as in visibility().
    if (body.site_id) {
      const projs = await this.access.projects(def.module_key, 'create');
      if (projs !== null) {
        const site = (await this.db.tx.$queryRaw<{ project_id: string | null }[]>(Prisma.sql`
          SELECT project_id::text AS project_id FROM sites WHERE id = ${body.site_id}::uuid`))[0];
        if (site?.project_id && !projs.includes(site.project_id)) throw problems.notFound('The record does not exist or is not visible to you.');
      }
    }
    const data = await this.workOrderData(key, body.data);
    await this.assertFieldTypes(key, body.record_type, data);
    const id = await this.call<string>(
      auth,
      Prisma.sql`SELECT reg_save_record(${key}::text, NULL::uuid, NULL::int, ${body.site_id ?? null}::uuid, ${body.record_type ?? null}::text, ${JSON.stringify(data)}::jsonb,
        ${body.custom ? JSON.stringify(body.custom) : null}::jsonb, ${body.external_party_id ?? null}::uuid, false)::text AS r`,
    );
    const made = await this.get(auth, key, id);
    await this.paymentGuard(key, made);
    await this.workOrderGuard(key, made);
    await this.acceptanceFollowUps(auth, key, id);
    await this.acceptanceRefresh(auth, key, id);
    return this.get(auth, key, id);
  }

  /**
   * R3-9 (migration 0972): Duplicate a record with options. Every copy goes through create() (reg_save_record), so the right to create, the locks, the computed fields, the form logic and the
   * audit apply to each copy, and each copy starts in entry with its own id. Values only the server owns (derived), files and the rows of child lists are not copied as values;
   * `copy_files` re-uploads the current file of each document slot through the normal upload path (a file that is refused is listed in `skipped_files`, it does not stop the copy);
   * `copy_links` off leaves the fields that point at a person, team, site, warehouse item or a linked register empty. `target_site_id` makes the copies on another site (a register that is
   * not site scoped ignores it). The most copies per action is the setting registers.duplicate (Settings).
   */
  async duplicate(auth: AuthContext, key: string, id: string, rawBody: unknown): Promise<{ items: Record<string, unknown>[]; skipped_files: { record_id: string; name: string; reason: string }[]; copied_files: number }> {
    const b = parse(duplicateSchema, rawBody ?? {});
    const lim = await this.db.tx.$queryRaw<{ m: number }[]>(Prisma.sql`SELECT (reg_duplicate_policy_json() ->> 'max_copies')::int AS m`);
    const max = lim[0]?.m ?? 10;
    if (b.copies > max) throw problems.validation([{ path: '/copies', code: 'too_many', message: `At most ${max} copies at a time.` }]);
    const { row, def } = await this.rowFor(auth, key, id);
    const { rows: fields } = await this.fieldRows(key);
    const linked = b.copy_links ? [] : (await this.db.tx.$queryRaw<{ field_code: string }[]>(Prisma.sql`SELECT field_code FROM register_links WHERE register_key = ${key}`)).map((x) => x.field_code);
    const skip = new Set<string>(linked);
    for (const f of fields) {
      if (f.derived || f.field_type === 'file' || f.field_type === 'child_list' || (!b.copy_links && LINK_FIELD_TYPES.includes(f.field_type))) skip.add(f.code);
    }
    const data: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(row.data ?? {})) if (!skip.has(k)) data[k] = v;
    const siteId = def.site_scoped ? (b.target_site_id ?? row.site_id ?? undefined) : undefined;
    const items: Record<string, unknown>[] = [];
    const skipped: { record_id: string; name: string; reason: string }[] = [];
    let copied = 0;
    for (let i = 0; i < b.copies; i += 1) {
      const made = await this.create(auth, key, {
        ...(siteId ? { site_id: siteId } : {}),
        ...(row.record_type ? { record_type: row.record_type } : {}),
        data,
        ...(row.custom && Object.keys(row.custom).length ? { custom: row.custom } : {}),
        ...(b.copy_links && row.external_party_id ? { external_party_id: row.external_party_id } : {}),
      });
      if (b.copy_files) {
        const r = await this.documents.copyRecordFiles(auth, key, id, String(made.id));
        copied += r.copied;
        for (const x of r.skipped) skipped.push({ record_id: String(made.id), ...x });
      }
      items.push(b.copy_files ? await this.get(auth, key, String(made.id)) : made);
    }
    return { items, skipped_files: skipped, copied_files: copied };
  }

  async update(auth: AuthContext, key: string, id: string, ifMatch: string | undefined, rawBody: unknown): Promise<Record<string, unknown>> {
    const version = parseIfMatch(ifMatch);
    const body = parse(patchSchema, rawBody);
    const { row } = await this.rowFor(auth, key, id, 'edit');
    const data = body.data ? await this.workOrderData(key, body.data, row.data ?? {}) : undefined;
    await this.assertFieldTypes(key, row.record_type, data);
    await this.call<string>(
      auth,
      Prisma.sql`SELECT reg_save_record(${key}::text, ${id}::uuid, ${version}::int, NULL::uuid, NULL::text, ${data ? JSON.stringify(data) : null}::jsonb,
        ${body.custom ? JSON.stringify(body.custom) : null}::jsonb, ${body.external_party_id ?? null}::uuid, ${body.external_party_id === null}::boolean)::text AS r`,
    );
    const saved = await this.get(auth, key, id);
    await this.paymentGuard(key, saved);
    await this.workOrderGuard(key, saved);
    await this.acceptanceFollowUps(auth, key, id);
    await this.acceptanceRefresh(auth, key, id);
    return this.get(auth, key, id);
  }

  /**
   * G-2 follow-up (migration 1421, Settings > Screens > Acceptance tests, off by default): a saved acceptance test with result Fail opens a QC snag through
   * qc_raise_snag, which checks the rights of the person who saves (Quality create, region, active finder) exactly as the snag screen does; a person without them gets
   * that refusal and the save rolls back with it. The snag id is kept in the test's `snag_record_id`, so a second save never opens a second snag. Nothing happens
   * when the switch is off, the snag type or severity is not set, or the result is not Fail.
   */
  private async acceptanceFollowUps(auth: AuthContext, key: string, id: string): Promise<void> {
    if (key !== 'acceptance_tests') return;
    const cfg = await this.db.tx.$queryRaw<{ j: { sections?: { acceptance?: unknown } } }[]>(Prisma.sql`SELECT ui_features_json() AS j`);
    const s = acceptanceSettings(cfg[0]?.j?.sections?.acceptance);
    if (!s.fail_opens_snag) return;
    const rows = await this.db.tx.$queryRaw<{ site_id: string | null; data: Record<string, unknown>; version: number }[]>(Prisma.sql`
      SELECT site_id::text AS site_id, data, version FROM register_records WHERE id = ${id}::uuid AND register_key = 'acceptance_tests' AND app_region_read(is_global, region_id)`);
    const r = rows[0];
    if (!r || !r.site_id || !shouldOpenSnag(s, r.data ?? {})) return;
    const t = snagText(r.data);
    const sid = await this.call<string>(auth, Prisma.sql`SELECT qc_raise_snag(${r.site_id}::uuid, ${s.snag_type_id}::uuid, NULL::uuid, ${s.snag_scope}::text,
      ${t.title}::text, ${t.description}::text, ${s.snag_severity}::text, NULL::uuid)::text AS r`);
    await this.call<string>(auth, Prisma.sql`SELECT reg_save_record('acceptance_tests'::text, ${id}::uuid, ${r.version}::int, NULL::uuid, NULL::text,
      ${JSON.stringify({ snag_record_id: sid })}::jsonb, NULL::jsonb, NULL::uuid, false)::text AS r`);
  }

  /**
   * G-2 follow-up (migration 1422): after an acceptance test is created, updated or moved through approval, the site is recalculated through acc_refresh_site (checks the
   * caller's rights, then the existing calc_refresh_site) so a task held by an acceptance gate opens at once. Only when the acceptance gate setting is on.
   */
  private async acceptanceRefresh(auth: AuthContext, key: string, id: string): Promise<void> {
    if (key !== 'acceptance_tests') return;
    const cfg = await this.db.tx.$queryRaw<{ j: { sections?: { acceptance?: unknown } } }[]>(Prisma.sql`SELECT ui_features_json() AS j`);
    if (!acceptanceSettings(cfg[0]?.j?.sections?.acceptance).gate_requires_pass) return;
    const rows = await this.db.tx.$queryRaw<{ site_id: string | null }[]>(Prisma.sql`SELECT site_id::text AS site_id FROM register_records WHERE id = ${id}::uuid AND register_key = 'acceptance_tests' AND app_region_read(is_global, region_id)`);
    const site = rows[0]?.site_id;
    if (site) await this.call<string>(auth, Prisma.sql`SELECT acc_refresh_site(${site}::uuid)::text AS r`);
  }

  async newVersion(auth: AuthContext, key: string, id: string, ifMatch: string | undefined): Promise<Record<string, unknown>> {
    const version = parseIfMatch(ifMatch);
    await this.rowFor(auth, key, id, 'edit');
    const rid = await this.call<string>(auth, Prisma.sql`SELECT reg_new_version(${id}::uuid, ${version}::int)::text AS r`);
    return this.get(auth, key, rid);
  }

  async transition(auth: AuthContext, key: string, id: string, action: RegisterTransition, ifMatch: string | undefined, rawBody: unknown): Promise<Record<string, unknown>> {
    const version = parseIfMatch(ifMatch);
    const body = parse(noteSchema, rawBody ?? {});
    if (action === 'reject' && (!body.note || body.note.trim() === '')) {
      throw new ProblemException(422, 'note_required', { detail: 'A rejection needs a note.', errors: [{ path: '/note', code: 'required', message: 'A note is required.' }] });
    }
    // submit is the entry holder's edit right, approve the approver's; review/reject at
    // the review level ride on view (the database decides the holder again).
    const { row } = await this.rowFor(auth, key, id, action === 'submit' ? 'edit' : action === 'approve' ? 'approve' : 'view');
    if (action === 'approve' && ['acceptance_tests', 'readiness_handover'].includes(key) && row.site_id) {
      const blockers = blockingNcrs(await this.qualityCapa(), await this.openNcrs(row.site_id));
      if (blockers.length) throw new ProblemException(409, 'conflict', {
        detail: `A critical non-conformance is still open for this site (${blockers.join(', ')}); acceptance stays blocked until its CAPA closure is verified.` });
    }
    if (key === 'corrective_work_orders' && ['submit', 'approve'].includes(action)) {
      await this.workOrderGuard(key, { data: row.data });
    }
    await setVia(this.db.tx, body.via);
    const stepOk = Boolean(await this.stepUp.validUntil(auth));
    // Separation of duties (approvals.separation_of_duties, seeded by 9920): the one shared helper
    // (approvals-engine/sod.ts) — a missing setting falls back to SOD_DEFAULT (off, as seeded), never on.
    // Break-glass needs an explicit reason + step-up and is written into the decision note.
    if (action === 'approve' || action === 'review') {
      body.note = (await assertSeparationOfDuties(this.door, auth, key, row.created_by, body.break_glass_reason, stepOk, body.note ?? null)) ?? undefined;
    }
    if (body.rejected_slots && action !== 'reject') {
      throw problems.validation([{ path: '/rejected_slots', code: 'invalid', message: 'Slots are named only with a rejection.' }]);
    }
    // the conditional documents that apply now are slots before the database gate counts the missing ones (Q131)
    if (action === 'submit') await this.documents.syncRecordById(id);
    // 999695: tolerance/CCB from the register approval path itself. Submit
    // evaluates the Authority & Tolerance Matrix and opens the linked
    // steering submission when the change is outside tolerance (the database
    // trigger enforces the same on every path); approve answers the loop
    // status after the transition, whose AFTER trigger has applied the
    // approved change to baseline draft/cost/EVM/risk with one Outbox event.
    if (key === 'change_control' && (action === 'submit' || action === 'approve')) {
      await this.call(auth, Prisma.sql`SELECT cc_ensure_steering(${id}::uuid) AS r`);
    }
    const info = await this.call<TransitionInfo>(
      auth,
      action === 'reject' && body.rejected_slots && body.rejected_slots.length > 0
        ? Prisma.sql`SELECT doc_record_reject(${id}::uuid, ${version}::int, ${body.note ?? null}::text, ${JSON.stringify(body.rejected_slots)}::jsonb) AS r`
        : Prisma.sql`SELECT reg_transition_record(${id}::uuid, ${version}::int, ${action}::text, ${body.note ?? null}::text, ${stepOk}::boolean) AS r`,
    );
    await this.acceptanceRefresh(auth, key, id);
    const out = await this.get(auth, key, id, info);
    if (key === 'change_control' && (action === 'submit' || action === 'approve')) {
      out.change_control_loop = await this.call(auth, Prisma.sql`SELECT cc_loop_status(${id}::uuid) AS r`);
    }
    return out;
  }

  async claim(auth: AuthContext, key: string, id: string, ifMatch: string | undefined, release: boolean): Promise<Record<string, unknown>> {
    const version = parseIfMatch(ifMatch);
    await this.rowFor(auth, key, id);
    const info = await this.call<TransitionInfo>(
      auth,
      release ? Prisma.sql`SELECT reg_release_record(${id}::uuid, ${version}::int) AS r` : Prisma.sql`SELECT reg_claim_record(${id}::uuid, ${version}::int) AS r`,
    );
    return this.get(auth, key, id, info);
  }

  /**
   * 0340: intake triage for the enabled registers (Issue Log, Change Control). Accept, reject (voids), merge as a duplicate (voids, links the
   * surviving record) or defer, with a note to the person who entered the record. Reject and merge ask for a step-up like a void does. The
   * database decides the holder, the state and the version again.
   */
  async triage(auth: AuthContext, key: string, id: string, ifMatch: string | undefined, rawBody: unknown): Promise<Record<string, unknown>> {
    const version = parseIfMatch(ifMatch);
    const body = parse(triageSchema, rawBody ?? {});
    if ((body.action === 'reject' || body.action === 'merge') && !body.note) {
      throw new ProblemException(422, 'note_required', { detail: 'A note is required for a rejection and for a merge.', errors: [{ path: '/note', code: 'required', message: 'A note is required.' }] });
    }
    await this.rowFor(auth, key, id);
    const stepOk = Boolean(await this.stepUp.validUntil(auth));
    await this.call<Record<string, unknown>>(
      auth,
      Prisma.sql`SELECT reg_triage_act(${id}::uuid, ${version}::int, ${body.action}::text, ${body.note ?? null}::text, ${body.duplicate_of ?? null}::uuid, ${stepOk}::boolean) AS r`,
    );
    return this.get(auth, key, id);
  }

  /** 0054 (Q221): move a permit draft to a qualified entry holder (the database decides who may and to whom). */
  async transfer(auth: AuthContext, key: string, id: string, ifMatch: string | undefined, rawBody: unknown): Promise<Record<string, unknown>> {
    const version = parseIfMatch(ifMatch);
    const body = parse(transferSchema, rawBody ?? {});
    await this.rowFor(auth, key, id);
    const info = await this.call<TransitionInfo>(auth, Prisma.sql`SELECT reg_permit_transfer(${id}::uuid, ${version}::int, ${body.note ?? null}::text) AS r`);
    return this.get(auth, key, id, info);
  }

  async void(auth: AuthContext, key: string, id: string, ifMatch: string | undefined, rawBody: unknown): Promise<Record<string, unknown>> {
    const version = parseIfMatch(ifMatch);
    const body = parse(reasonSchema, rawBody ?? {});
    await this.rowFor(auth, key, id, 'delete');
    await this.stepUp.require(auth);
    await this.call<boolean>(auth, Prisma.sql`SELECT true AS r FROM (SELECT reg_void_record(${id}::uuid, ${version}::int, ${body.reason}::text)) v`);
    return this.get(auth, key, id);
  }

  /** 0103 (0.15.22): lock or unlock one record. The administer grant and the record version are checked by the database; step-up here. The version is not changed. */
  async setRecordLock(auth: AuthContext, key: string, id: string, ifMatch: string | undefined, rawBody: unknown, locked: boolean): Promise<Record<string, unknown>> {
    const version = parseIfMatch(ifMatch);
    const body = parse(lockReasonSchema, rawBody ?? {});
    await this.rowFor(auth, key, id, 'administer');
    await this.stepUp.require(auth);
    await this.call<boolean>(auth, Prisma.sql`SELECT true AS r FROM (SELECT reg_record_lock_set(${id}::uuid, ${version}::int, ${locked}::boolean, ${body.reason}::text)) v`);
    return this.get(auth, key, id);
  }

  /** 0103 (0.15.22): lock or unlock one column of a register for every record (administer in every region, checked by the database). */
  async setColumnLock(auth: AuthContext, key: string, code: string, rawBody: unknown, locked: boolean): Promise<Record<string, unknown>> {
    const body = parse(lockReasonSchema, rawBody ?? {});
    await this.definition(key);
    await this.stepUp.require(auth);
    await this.call<boolean>(auth, Prisma.sql`SELECT true AS r FROM (SELECT reg_column_lock_set(${key}::text, ${code}::text, ${locked}::boolean, ${body.reason}::text)) v`);
    return { register_key: key, field_code: code, locked };
  }

  /**
   * Q267: a System Admin cancels an approved Quality register record of type snag that was entered by mistake. A reason and step-up are required; the
   * record is voided, its QC snag is cancelled with it, and the database audits it (register_record_cancel_snag). The database decides again.
   */
  async cancelSnagRecord(auth: AuthContext, id: string, ifMatch: string | undefined, rawBody: unknown): Promise<Record<string, unknown>> {
    const version = parseIfMatch(ifMatch);
    const body = parse(cancelSnagSchema, rawBody ?? {});
    await this.rowFor(auth, 'quality', id, 'administer');
    if (!auth.state.isAdmin) throw problems.forbidden('action_forbidden', 'Only a System Admin cancels an approved Quality snag record.');
    await this.stepUp.require(auth);
    const stepOk = Boolean(await this.stepUp.validUntil(auth));
    await this.call(auth, Prisma.sql`SELECT qc_cancel_snag_record(${id}::uuid, ${version}::int, ${body.reason}::text, ${stepOk}::boolean) AS r`);
    return this.get(auth, 'quality', id);
  }

  /**
   * B14 (F12): re-inspection of a failed Quality inspection. A QC or ITP record whose result is Fail or Rejected gets a NEW record of the same type, site, party and
   * description (stage, activity, point type, severity and team copied), result Pending, and `linked_record` naming the failed one. It goes through the normal create
   * (reg_save_record), so every right, region, field rule and the L1/L2 route of a new record apply; the failed record is not touched (no state, owner or date change).
   * Only the approved version in force is re-inspected. One open re-inspection per failed record: a second call while the first is still Pending answers 409.
   */
  async reinspect(auth: AuthContext, id: string): Promise<Record<string, unknown>> {
    const { row } = await this.rowFor(auth, 'quality', id, 'create');
    const d = row.data;
    const str = (k: string): string => (typeof d[k] === 'string' ? (d[k] as string).trim() : '');
    if (row.record_type !== 'qc' && row.record_type !== 'itp') throw problems.validation([{ path: '/record_type', code: 'invalid', message: 'Only a QC or ITP inspection is re-inspected.' }]);
    if (!['fail', 'rejected'].includes(str('result').toLowerCase())) throw problems.validation([{ path: '/data/result', code: 'invalid', message: 'Only an inspection with result Fail or Rejected is re-inspected.' }]);
    if (row.state !== 'approved' || !row.is_current) throw problems.validation([{ path: '/state', code: 'invalid', message: 'Only an approved inspection (the version in force) is re-inspected.' }]);
    const code = str('record_code');
    if (!code) throw problems.validation([{ path: '/data/record_code', code: 'required', message: 'The inspection has no Record ID.' }]);
    const prior = await this.db.tx.$queryRaw<{ code: string; result: string; state: string }[]>(Prisma.sql`
      SELECT r.data ->> 'record_code' AS code, coalesce(r.data ->> 'result', '') AS result, r.state::text AS state
      FROM register_records r WHERE r.register_key = 'quality' AND NOT EXISTS (SELECT 1 FROM register_records n WHERE n.entity_id = r.entity_id AND n.version_no > r.version_no) AND r.state <> 'voided'
        AND (r.data ->> 'linked_record' = ${code}::text OR r.data ->> 'failure_event_key' = ${failureEventKey(code)}::text)
        AND r.record_type IN ('qc', 'itp') AND app_region_read(r.is_global, r.region_id)
        AND (${row.site_id ?? null}::uuid IS NULL OR r.site_id = ${row.site_id ?? null}::uuid)`);
    // is_current is only the latest APPROVED version (018), so a pending
    // re-inspection (state entry) is found by latest version_no, not is_current.
    // One failure event, one open follow-up (quality-capa.rules): a pending
    // re-inspection or an already passed one refuses a duplicate chain.
    const gate = reinspectionGate(prior);
    if (!gate.allowed) throw new ProblemException(409, 'conflict', {
      detail: gate.code === 'failure_already_closed'
        ? 'This failure already closed with a passed re-inspection.'
        : 'This inspection already has a re-inspection that is still pending.' });
    const next = `${code}-R${gate.next_round}`.slice(0, 100);
    const data: Record<string, unknown> = { record_code: next, result: 'Pending', linked_record: code, failure_event_key: failureEventKey(code) };
    for (const k of ['stage', 'activity', 'point_type', 'description', 'severity', 'team_id']) if (d[k] !== undefined && d[k] !== null && d[k] !== '') data[k] = d[k];
    return this.create(auth, 'quality', { site_id: row.site_id ?? undefined, record_type: row.record_type, data, external_party_id: row.external_party_id });
  }

  /** 11990: the quality NCR/CAPA settings (ui.features section quality_capa; the seed fills a missing section). */
  private async qualityCapa(): Promise<QualityCapaSettings> {
    const cfg = await this.db.tx.$queryRaw<{ j: { sections?: { quality_capa?: unknown } } }[]>(Prisma.sql`SELECT ui_features_json() AS j`);
    return qualityCapaSettings(cfg[0]?.j?.sections?.quality_capa);
  }

  private async openNcrs(siteId: string): Promise<{ code: string; severity: string; status: string; state: string }[]> {
    return this.db.tx.$queryRaw<{ code: string; severity: string; status: string; state: string }[]>(Prisma.sql`
      SELECT coalesce(r.data ->> 'record_code', '') AS code, coalesce(r.data ->> 'severity', '') AS severity,
        coalesce(r.data ->> 'ncr_status', 'Open') AS status, r.state::text AS state
      FROM register_records r WHERE r.register_key = 'quality' AND r.record_type = 'ncr' AND NOT EXISTS (SELECT 1 FROM register_records n WHERE n.entity_id = r.entity_id AND n.version_no > r.version_no)
        AND r.state <> 'voided' AND r.site_id = ${siteId}::uuid AND app_region_read(r.is_global, r.region_id)`);
  }

  /**
   * 11990: a failed approved QC/ITP inspection raises its ONE non-conformance in the existing Quality register
   * (record type ncr, linked_record = the failed code, failure_event_key = the idempotency key of the event).
   * A repeat call answers the existing NCR instead of duplicating the chain. Severity, SLA due date and the
   * contractor (external party) come from the settings and the failed record; root cause and the corrective /
   * preventive actions are filled on the NCR record itself through the normal edit and L1/L2 route, whose
   * transitions notify the holders. No parallel register or engine.
   */
  async raiseNcr(auth: AuthContext, id: string): Promise<Record<string, unknown>> {
    const { row } = await this.rowFor(auth, 'quality', id, 'create');
    const d = row.data;
    const str = (k: string): string => (typeof d[k] === 'string' ? (d[k] as string).trim() : '');
    if (row.record_type !== 'qc' && row.record_type !== 'itp') throw problems.validation([{ path: '/record_type', code: 'invalid', message: 'Only a QC or ITP inspection raises a non-conformance.' }]);
    if (!['fail', 'rejected'].includes(str('result').toLowerCase())) throw problems.validation([{ path: '/data/result', code: 'invalid', message: 'Only an inspection with result Fail or Rejected raises a non-conformance.' }]);
    if (row.state !== 'approved' || !row.is_current) throw problems.validation([{ path: '/state', code: 'invalid', message: 'Only an approved inspection (the version in force) raises a non-conformance.' }]);
    const code = str('record_code');
    if (!code) throw problems.validation([{ path: '/data/record_code', code: 'required', message: 'The inspection has no Record ID.' }]);
    const settings = await this.qualityCapa();
    if (!severityOpensNcr(settings, str('severity'))) throw problems.validation([{ path: '/data/severity', code: 'invalid', message: 'This severity does not open a non-conformance under the quality settings.' }]);
    const existing = await this.db.tx.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT r.id::text AS id FROM register_records r WHERE r.register_key = 'quality' AND r.record_type = 'ncr'
        AND NOT EXISTS (SELECT 1 FROM register_records n WHERE n.entity_id = r.entity_id AND n.version_no > r.version_no) AND r.state <> 'voided' AND r.data ->> 'failure_event_key' = ${failureEventKey(code)}::text
        AND app_region_read(r.is_global, r.region_id) LIMIT 1`);
    if (existing[0]) return this.get(auth, 'quality', existing[0].id);
    const today = new Date().toISOString().slice(0, 10);
    const data: Record<string, unknown> = {
      record_code: `${code}-NCR`.slice(0, 100), linked_record: code, failure_event_key: failureEventKey(code),
      severity: str('severity'), description: str('description'), ncr_status: 'Open',
      raised_date: today, due_date: capaDueDate(settings, str('severity'), today),
    };
    for (const k of ['stage', 'activity', 'point_type', 'team_id']) if (d[k] !== undefined && d[k] !== null && d[k] !== '') data[k] = d[k];
    return this.create(auth, 'quality', { site_id: row.site_id ?? undefined, record_type: 'ncr', data, external_party_id: row.external_party_id });
  }

  /**
   * 11990: CAPA closure of an NCR. The caller is the reviewer and must be independent of the action owner and
   * the raiser (when the setting is on); closure needs named evidence on the record, a passed approved
   * re-inspection of the failed record, and an effectiveness check whose due date has arrived. Nothing else
   * closes an NCR: a notification or an Ask answer never writes this state.
   */
  async closeCapa(auth: AuthContext, id: string): Promise<Record<string, unknown>> {
    const { row } = await this.rowFor(auth, 'quality', id, 'approve');
    if (row.record_type !== 'ncr') throw problems.validation([{ path: '/record_type', code: 'invalid', message: 'Only a non-conformance record closes through the CAPA door.' }]);
    const d = row.data;
    const str = (k: string): string => (typeof d[k] === 'string' ? (d[k] as string).trim() : '');
    if (['closed', 'verified'].includes(str('ncr_status').toLowerCase())) throw new ProblemException(409, 'conflict', { detail: 'This non-conformance is already closed.' });
    const failedCode = str('linked_record');
    const retests = failedCode ? await this.db.tx.$queryRaw<{ code: string; result: string; state: string }[]>(Prisma.sql`
      SELECT r.data ->> 'record_code' AS code, coalesce(r.data ->> 'result', '') AS result, r.state::text AS state
      FROM register_records r WHERE r.register_key = 'quality' AND NOT EXISTS (SELECT 1 FROM register_records n WHERE n.entity_id = r.entity_id AND n.version_no > r.version_no) AND r.state <> 'voided'
        AND r.data ->> 'linked_record' = ${failedCode}::text AND r.record_type IN ('qc', 'itp')
        AND app_region_read(r.is_global, r.region_id)`) : [];
    const passed = retests.find((r) => ['pass', 'passed', 'accepted'].includes(r.result.trim().toLowerCase()) && r.state === 'approved');
    const settings = await this.qualityCapa();
    const errors = capaClosureErrorsFor(settings, {
      action_owner_id: str('action_owner') || null,
      raised_by_id: row.created_by,
      reviewer_id: auth.user.id,
      evidence_refs: str('evidence_refs') ? str('evidence_refs').split(/[\n,;]+/) : [],
      retest: passed ? { record_code: passed.code, result: passed.result, state: passed.state } : (retests[0] ? { record_code: retests[0].code, result: retests[0].result, state: retests[0].state } : null),
      effectiveness_check: str('effectiveness_check') || null,
      effectiveness_due_date: str('effectiveness_due_date') || null,
      today: new Date().toISOString().slice(0, 10),
    });
    if (errors.length) throw problems.validation(errors.map((e) => ({ path: '/data', code: e, message: `CAPA closure is refused: ${e}.` })));
    await this.call<string>(auth, Prisma.sql`SELECT reg_save_record('quality'::text, ${id}::uuid, ${row.version}::int, NULL::uuid, NULL::text,
      ${JSON.stringify({ ncr_status: 'Verified', closed_date: new Date().toISOString().slice(0, 10), verification: `Verified by ${auth.user.id}` })}::jsonb, NULL::jsonb, NULL::uuid, false)::text AS r`);
    return this.get(auth, 'quality', id);
  }

  /** INIT-05/PMI-02: initiation Quality/Acceptance assessment, role
   * holders and acceptance gate. Preview only under the caller's own
   * quality view scope; NCR/CAPA writing stays with the register
   * doors, sending with centralized notifications. */
  async initiationQualityAssessment(auth: AuthContext, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    const regions = await this.access.regions('quality', 'view');
    if (regions && regions.length === 0) throw problems.forbidden('action_forbidden', 'You need view on quality for the initiation assessment.');
    void auth;
    const capa = await this.qualityCapa();
    try {
      const verdict = assessInitiationQualityPlan(body.plan as InitiationQualityPlan,
        { ...capa.initiation, ...(body.settings as object ?? {}) } as never, capa);
      const roles = assessInitiationQualityRoleHolders((body.role_holders as never) ?? {});
      const gate = body.acceptance ? initiationAcceptanceGate(body.acceptance as never) : null;
      const problemsList = [...verdict.problems, ...roles.problems, ...(gate?.problems ?? [])];
      return { preview_only: true, writes: false, ready: problemsList.length === 0,
        problems: problemsList, warnings: [...verdict.warnings, ...roles.warnings],
        dashboard_row: { ...verdict.dashboard_row, ready: problemsList.length === 0 },
        triggers: verdict.triggers, acceptance_gate: gate,
        permissions: INITIATION_QUALITY_PERMISSIONS,
        settings: effectiveInitiationQualitySettings({ ...capa.initiation, ...(body.settings as object ?? {}) }),
        quality_capa_settings: capa, caller_scope: { regions: regions ?? 'all' } };
    } catch (e) {
      throw problems.validation([{ path: '/plan', code: 'invalid', message: e instanceof Error ? e.message : 'Initiation assessment refused.' }]);
    }
  }

  /** PMI-02 report: open/overdue/repeat NCRs in the caller's region
   * scope (app_region_read), with overdue/recurrence escalation. */
  async ncrReport(auth: AuthContext): Promise<Record<string, unknown>> {
    const regions = await this.access.regions('quality', 'view');
    if (regions && regions.length === 0) throw problems.forbidden('action_forbidden', 'You need view on quality for the NCR report.');
    const projs = await this.access.projects('quality', 'view');
    void auth;
    const rows = await this.db.tx.$queryRaw<NcrReportRow[]>(Prisma.sql`
      SELECT coalesce(r.data ->> 'record_code', '') AS code,
        coalesce(r.data ->> 'severity', '') AS severity,
        coalesce(r.data ->> 'ncr_status', 'Open') AS status, r.state::text AS state,
        r.data ->> 'due_date' AS due_date, r.data ->> 'raised_date' AS raised_date,
        r.data ->> 'linked_record' AS linked_record, s.site_code AS site_code,
        ep.name AS contractor
      FROM register_records r
      LEFT JOIN sites s ON s.id = r.site_id
      LEFT JOIN external_parties ep ON ep.id = r.external_party_id
      WHERE r.register_key = 'quality' AND r.record_type = 'ncr' AND NOT EXISTS (SELECT 1 FROM register_records n WHERE n.entity_id = r.entity_id AND n.version_no > r.version_no)
        AND r.state <> 'voided' AND ${this.visibility(regions, projs)}`);
    const capa = await this.qualityCapa();
    const report = ncrEscalationReport(rows, new Date().toISOString().slice(0, 10), capa);
    return { ...report, settings: capa, caller_scope: { regions: regions ?? 'all' } };
  }

  /** INIT-AI: governed AI draft under the caller's own permission and
   * scope; enabled only by the stored quality_capa admin setting.
   * AI never closes an NCR, accepts, approves, submits or sends. */
  async initiationQualityAiDraft(auth: AuthContext, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    const regions = await this.access.regions('quality', 'view');
    if (regions && regions.length === 0) throw problems.forbidden('action_forbidden', 'You need view on quality for an initiation AI draft.');
    const capa = await this.qualityCapa();
    try {
      const draft = buildInitiationQualityAiDraft({ ...body, proposed_by: auth.user.id,
        settings: { ai_draft_enabled: capa.ai_draft_enabled === true || capa.initiation.ai_draft_enabled } } as never);
      return { preview_only: true, writes: false, draft,
        review_roles: ['quality', 'senior_user', 'senior_supplier', 'assurance'],
        approve_roles: ['executive_sponsor', 'steering_board', 'senior_user', 'acceptance'],
        forbidden_ai_actions: ['approve', 'submit', 'send', 'activate', 'accept', 'close_ncr'],
        caller_scope: { user_id: auth.user.id, regions: regions ?? 'all' } };
    } catch (e) {
      throw problems.validation([{ path: '/draft', code: 'invalid', message: e instanceof Error ? e.message : 'AI draft refused.' }]);
    }
  }

  /** INIT-AI persisted (12223): save in the one initiation draft store. */
  async initiationQualityDraftCreate(auth: AuthContext, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    const preview = await this.initiationQualityAiDraft(auth, body) as { draft: Record<string, unknown> };
    const payload = { ...preview.draft, surface_link: '/registers/quality' };
    const rows = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(Prisma.sql`
      SELECT initiation_draft_save('quality', ${JSON.stringify(payload)}::jsonb) AS j`);
    return { preview_only: false, writes: true, draft: rows[0]!.j,
      permissions: INITIATION_QUALITY_PERMISSIONS, caller_scope: { user_id: auth.user.id } };
  }
  async initiationQualityDraftList(auth: AuthContext, q: Record<string, unknown>): Promise<Record<string, unknown>> {
    const regions = await this.access.regions('quality', 'view');
    if (regions && regions.length === 0) throw problems.forbidden('action_forbidden', 'You need view on quality for initiation drafts.');
    void auth;
    const rows = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(Prisma.sql`
      SELECT initiation_draft_list('quality',
        ${typeof q.initiation_card_ref === 'string' ? q.initiation_card_ref : null}::text,
        ${typeof q.status === 'string' ? q.status : null}::text) AS j`);
    return rows[0]!.j;
  }
  async initiationQualityDraftGet(id: string): Promise<Record<string, unknown>> {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    const rows = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(Prisma.sql`
      SELECT initiation_draft_get(${id}::uuid) AS j`);
    return rows[0]!.j;
  }
  async initiationQualityDraftTransition(id: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    const rows = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(Prisma.sql`
      SELECT initiation_draft_transition(${id}::uuid, ${String(body.action ?? '')}::text,
        ${typeof body.current_version === 'number' ? body.current_version : null}::int,
        ${typeof body.reason === 'string' ? body.reason : null}::text) AS j`);
    return rows[0]!.j;
  }

  async initiationQualityRoles(body: Record<string, unknown>): Promise<Record<string, unknown>> {
    const regions = await this.access.regions('quality', 'view');
    if (regions && regions.length === 0) throw problems.forbidden('action_forbidden', 'You need view on quality for the role matrix.');
    return { matrix: INITIATION_QUALITY_ROLE_MATRIX,
      holders: assessInitiationQualityRoleHolders((body.role_holders as never) ?? {}),
      verdict: body.role && body.action ? initiationQualityAuthority(body as never) : null };
  }

  // ------------------------------------------------------------------ Q111: the explicit conversion of the old free text of a meeting
  async legacyProposal(auth: AuthContext, key: string, id: string, perspectiveValue?: unknown, projectValue?: unknown): Promise<Record<string, unknown>> {
    if (key !== 'meetings') throw problems.notFound('Only a meeting has old text to convert.');
    // Item 14: a perspective / one-project read of the proposal answers 404
    // for another project's meeting, exactly like the record read itself.
    const { row } = await this.rowFor(auth, key, id, 'view', this.perspectiveParam(key, perspectiveValue), this.projectParam(projectValue));
    const d = row.data as Record<string, unknown>;
    const str = (k: string) => (typeof d[k] === 'string' ? (d[k] as string) : null);
    const done = await this.db.tx.$queryRaw<{ n: bigint }[]>(Prisma.sql`
      SELECT count(*) AS n FROM register_records WHERE entity_id = ${row.entity_id}::uuid AND data ? 'legacy_converted_at'`);
    const tokens = (t: string | null, re: RegExp) => [...new Set((t ?? '').split(re).map((x) => x.trim()).filter(Boolean))];
    const attendees: Record<string, unknown>[] = [], sites: Record<string, unknown>[] = [];
    const unmatched = { attendees: [] as string[], sites: [] as string[] };
    for (const t of tokens(str('attendees'), /[,;\n]+/)) {
      const u = await this.db.tx.$queryRaw<{ id: string; display_name: string; employee_id: string | null }[]>(Prisma.sql`
        SELECT id::text AS id, display_name, employee_id FROM users WHERE deleted_at IS NULL
          AND (lower(display_name) = lower(${t}) OR lower(email) = lower(${t}) OR btrim(employee_id) = ${t}) LIMIT 2`);
      if (u.length === 1 && u[0]) attendees.push({ text: t, user_id: u[0].id, display_name: u[0].display_name, employee_id: u[0].employee_id?.trim() ?? null });
      else unmatched.attendees.push(t);
    }
    // the sites the caller may link: those of the regions of the register's module (the same rule as the multi-site field)
    const regs = await this.access.regions('meetings', 'view');
    const projs = await this.access.projects('meetings', 'view');
    for (const t of tokens(str('linked_sites'), /[,;\s]+/)) {
      const s2 = await this.db.tx.$queryRaw<{ id: string; site_code: string }[]>(Prisma.sql`
        SELECT id::text AS id, site_code FROM sites WHERE upper(site_code) = upper(${t})
          ${regs === null ? Prisma.empty : Prisma.sql`AND region_id = ANY(${regs}::int[])`}
          ${projs === null ? Prisma.empty : Prisma.sql`AND (project_id IS NULL OR project_id = ANY(${projs}::uuid[]))`} LIMIT 1`);
      if (s2[0]) sites.push({ text: t, site_id: s2[0].id, site_code: s2[0].site_code });
      else unmatched.sites.push(t);
    }
    // each line of the old action text is one proposed action; the owner and the due date are for the person to fill (nothing becomes a task by itself)
    const actions = (str('action_items') ?? '').split(/\n+/).map((x) => x.replace(/^\s*(?:[-*\u2022]|\d+[.)])\s*/, '').trim()).filter(Boolean)
      .map((description) => ({ description, status: 'Open' }));
    return {
      record_id: row.id,
      converted: Number(done[0]?.n ?? 0) > 0,
      legacy: { attendees: str('attendees'), linked_sites: str('linked_sites'), minutes_ref: str('minutes_ref'), action_items: str('action_items') },
      attendees, sites, action_items: actions, unmatched,
      minutes_note: str('minutes_ref'),
    };
  }

  async legacyApply(auth: AuthContext, key: string, id: string, ifMatch: string | undefined, rawBody: unknown): Promise<Record<string, unknown>> {
    if (key !== 'meetings') throw problems.notFound('Only a meeting has old text to convert.');
    const version = parseIfMatch(ifMatch);
    const body = parse(convertSchema, rawBody);
    await this.rowFor(auth, key, id, 'edit');
    await this.call<string>(auth, Prisma.sql`SELECT reg_meeting_convert(${id}::uuid, ${version}::int, ${JSON.stringify(body.values)}::jsonb, ${body.reason}::text)::text AS r`);
    return this.get(auth, key, id);
  }

  // ------------------------------------------------------------------ comments (X3)
  async comments(auth: AuthContext, key: string, id: string, q: Record<string, unknown>) {
    const { row, def } = await this.rowFor(auth, key, id, 'view', this.perspectiveParam(key, oneParam(q, 'perspective')), this.projectParam(oneParam(q, 'project_id')));
    const regs = await this.access.requireRegions(def.module_key, 'view');
    const { page, limit, next_cursor } = await listCommentRows(this.db.tx, { kind: 'register_record', id: row.id, key }, q, regs);
    return { items: await this.workflow.commentDtos(page, auth.user.id), page: { limit, next_cursor } };
  }

  async addComment(auth: AuthContext, key: string, id: string, rawBody: unknown) {
    const body = parse(commentSchema, rawBody);
    const { row } = await this.rowFor(auth, key, id);
    const mentions = await resolveMentions(this.db.tx, body.body, body.mention_user_ids);
    // N-062 and ENG-27: one door writes the comment, its mentions and a reply and/or a field, in the same transaction (a refused reply writes no comment)
    const cid = await this.call<string>(auth, commentPostSql({ kind: 'register_record', id: row.id, key }, body, mentions));
    const [dto] = await this.workflow.commentDtos(await commentRowById(this.db.tx, cid), auth.user.id);
    return dto;
  }
}

/** A2 (0780): the derived risk score (probability x impact) and its band, added on read to the data of a risk; never stored, never typed. ENG-19 (0.15.4918): the band edges come from the risk_matrix context of the shared thresholds store. */
export function withRiskScore(data: Record<string, unknown>, th: RiskThresholds = RISK_DEFAULT): Record<string, unknown> {
  const num = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : Number.NaN);
  const score = riskScore(num(data.probability), num(data.impact));
  if (score === null) return data;
  const band = riskBand(score, th);
  return { ...data, risk_score: score, ...(band ? { risk_level: band } : {}) };
}

/** L10 (0889): the invoiced total of one order from the per-key sums of its invoices (an invoice names the order by record id or entity id); null when no invoice names it. */
export function invoicedTotalFor(byKey: Map<string, number>, id: string, entityId: string): number | null {
  const a = byKey.get(id);
  const b = entityId !== id ? byKey.get(entityId) : undefined;
  if (a === undefined && b === undefined) return null;
  return (a ?? 0) + (b ?? 0);
}
