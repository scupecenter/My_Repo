import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { parseIfMatch } from '../common/etag';
import { ProblemException } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { DbCallService } from '../db/db-call.service';
import { OM_COST_CLASSES, OM_RETENTION_ACTIONS } from './om-fac.rules';

const putSettings = z.object({
  reason: z.string().trim().min(3).max(1000),
  enabled: z.boolean(),
  retention_release_pct: z.number().min(0).max(100),
  require_dlp_end: z.boolean(),
  require_zero_critical_snags: z.boolean().optional(),
  auto_route_dlp_fault_to_contractor: z.boolean().optional(),
  default_retention_pct: z.number().min(0).max(100).optional(),
  cost_class_rules: z.object({
    warranty: z.enum(['CAPEX', 'OPEX']),
    post_warranty: z.enum(['CAPEX', 'OPEX']),
    capital_replacement: z.enum(['CAPEX', 'OPEX']),
  }).strict().optional(),
  material_variance_tolerance_qty: z.number().min(0),
  ai: z.object({ can_execute: z.literal(false) }).strict(),
}).strict();
const facCreate = z.object({
  project_id: uuidSchema,
  site_id: uuidSchema.nullish(),
  contractor_record_id: uuidSchema,
  custody_holder_id: uuidSchema,
  dlp_end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
  retention_total: z.number().min(0).default(0),
  currency: z.string().regex(/^[A-Z]{3}$/).default('LYD'),
  idempotency_key: z.string().trim().min(8).max(200).nullish(),
}).strict();
const facIssue = z.object({ waiver_reason: z.string().trim().min(3).max(1000).nullish() }).strict();
const retentionRequest = z.object({
  fac_id: uuidSchema,
  amount: z.number().positive(),
  po_ref: z.string().trim().min(1).max(200).nullish(),
  ipc_no: z.string().trim().min(1).max(200).nullish(),
  idempotency_key: z.string().trim().min(8).max(200).nullish(),
}).strict();
const retentionDecide = z.object({ action: z.enum(OM_RETENTION_ACTIONS) }).strict();
const costLine = z.object({
  project_id: uuidSchema,
  fault_id: uuidSchema.nullish(),
  contractor_record_id: uuidSchema.nullish(),
  custody_holder_id: uuidSchema,
  cost_class: z.enum(OM_COST_CLASSES),
  description: z.string().trim().min(1).max(400),
  amount: z.number().min(0).default(0),
  currency: z.string().regex(/^[A-Z]{3}$/).default('LYD'),
  material_ref: z.string().trim().min(1).max(200).nullish(),
  qty_issued: z.number().min(0).default(0),
  qty_returned: z.number().min(0).default(0),
  qty_consumed: z.number().min(0).default(0),
  unit_cost: z.number().min(0).default(0),
  idempotency_key: z.string().trim().min(8).max(200).nullish(),
}).strict();
const costClose = z.object({ variance_reason: z.string().trim().min(3).max(1000).nullish() }).strict();
const projectOnly = z.object({ project_id: uuidSchema }).strict();

/** O&M FAC/costs (999737, PR7). Off by default. Database doors decide FAC
 * gates, retention ceilings, self-approval bans, warranty routing and
 * material variance; this service only validates shapes. */
@Injectable()
export class OmFacService {
  constructor(
    private readonly db: DbCallService,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
  ) {}

  private door<T>(sql: Prisma.Sql): Promise<T> {
    return this.db.result<T>(sql);
  }

  /** GET /om/policy-single-source (REL-12, 12938). */
  async policySingleSource() {
    return this.door<Record<string, unknown>>(
      Prisma.sql`SELECT om_policy_single_source_json() AS r`);
  }
  /** POST /om/policy-converge (REL-12, 12938): admin convergence door. */
  async policyConverge(raw: unknown) {
    const reason = (raw as { reason?: string })?.reason;
    if (!reason || reason.trim().length < 3) throw new Error('reason is required');
    return this.door<Record<string, unknown>>(
      Prisma.sql`SELECT om_policy_converge_json(${reason.trim()}::text) AS r`);
  }

  async settings() {
    return this.door<Record<string, unknown>>(Prisma.sql`SELECT om_fac_json() AS r`);
  }

  async putSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    if (!(await this.access.isSystemAdmin())) {
      throw new ProblemException(403, 'action_forbidden', {
        detail: 'Only a System Admin sets O&M FAC and costs.',
      });
    }
    await this.stepUp.require(auth);
    const version = parseIfMatch(ifMatch);
    const b = parse(putSettings, raw);
    const { reason, ...cfg } = b;
    return this.door<Record<string, unknown>>(Prisma.sql`
      SELECT admin_save_om_fac(${JSON.stringify(cfg)}::jsonb, ${reason}::text, ${version}::int) AS r`);
  }

  async createFac(raw: unknown) {
    const b = parse(facCreate, raw);
    return this.door<Record<string, unknown>>(Prisma.sql`
      SELECT om_fac_create(${JSON.stringify(b)}::jsonb) AS r`);
  }

  async issueFac(id: string, raw: unknown) {
    const b = parse(facIssue, raw ?? {});
    return this.door<Record<string, unknown>>(Prisma.sql`
      SELECT om_fac_issue(${id}::uuid, ${b.waiver_reason ?? null}::text) AS r`);
  }

  async requestRetention(raw: unknown) {
    const b = parse(retentionRequest, raw);
    return this.door<Record<string, unknown>>(Prisma.sql`
      SELECT om_retention_request(${JSON.stringify(b)}::jsonb) AS r`);
  }

  async decideRetention(id: string, raw: unknown) {
    const b = parse(retentionDecide, raw);
    return this.door<Record<string, unknown>>(Prisma.sql`
      SELECT om_retention_decide(${id}::uuid, ${b.action}::text) AS r`);
  }

  async warrantyRoute(faultId: string) {
    return this.door<Record<string, unknown>>(Prisma.sql`
      SELECT om_fault_warranty_route(${faultId}::uuid) AS r`);
  }

  async createCostLine(raw: unknown) {
    const b = parse(costLine, raw);
    return this.door<Record<string, unknown>>(Prisma.sql`
      SELECT om_cost_line_create(${JSON.stringify(b)}::jsonb) AS r`);
  }

  async closeCostLine(id: string, raw: unknown) {
    const b = parse(costClose, raw ?? {});
    return this.door<Record<string, unknown>>(Prisma.sql`
      SELECT om_cost_line_close(${id}::uuid, ${b.variance_reason ?? null}::text) AS r`);
  }

  async costSummary(query: unknown) {
    const q = parse(projectOnly, query);
    return this.door<Record<string, unknown>>(Prisma.sql`
      SELECT om_cost_summary(${q.project_id}::uuid) AS r`);
  }
}
