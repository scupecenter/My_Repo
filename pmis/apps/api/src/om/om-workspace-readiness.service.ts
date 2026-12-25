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
import { OM_READINESS_ACTIONS, OM_SHARE_KINDS } from './om-workspace-readiness.rules';

const putSettings = z.object({
  reason: z.string().trim().min(3).max(1000),
  enabled: z.boolean(),
  hypercare_days: z.number().int().min(1).max(365),
  share_max_days: z.number().int().min(1).max(365),
  mobile_delta_max: z.number().int().min(1).max(5000),
  ai: z.object({ can_execute: z.literal(false) }).strict(),
}).strict();
const switchBody = z.object({ project_id: uuidSchema }).strict();
const siteHubQuery = z.object({ project_id: uuidSchema, site_id: uuidSchema }).strict();
const deltaQuery = z.object({
  project_id: uuidSchema,
  device_ref: z.string().trim().min(1).max(200),
  since: z.string().datetime().optional(),
}).strict();
const ackBody = z.object({
  project_id: uuidSchema,
  device_ref: z.string().trim().min(1).max(200),
  acked_until: z.string().datetime(),
}).strict();
const shareCreate = z.object({
  project_id: uuidSchema,
  resource_kind: z.enum(OM_SHARE_KINDS),
  resource_id: uuidSchema,
  shared_with: uuidSchema,
  days: z.number().int().min(1).max(365).default(30),
}).strict();
const projectOnly = z.object({ project_id: uuidSchema }).strict();
const readinessCreate = z.object({
  project_id: uuidSchema,
  site_id: uuidSchema.nullish(),
  contractor_record_id: uuidSchema.nullish(),
  custody_holder_id: uuidSchema.nullish(),
  gate_kind: z.enum(['operational_readiness', 'go_no_go', 'hypercare']).default('operational_readiness'),
  checklist: z.array(z.object({
    key: z.string().trim().min(1).max(100),
    label: z.string().trim().min(1).max(300),
    passed: z.boolean(),
  }).strict()).max(200).default([]),
}).strict();
const readinessDecide = z.object({
  action: z.enum(OM_READINESS_ACTIONS),
  reason: z.string().trim().min(3).max(1000).nullish(),
}).strict();

/** O&M workspace (999744, PR8). Off by default. Database doors decide
 * membership, scope, checklist GO, hypercare exit and share ceilings. */
@Injectable()
export class OmWorkspaceReadinessService {
  constructor(
    private readonly db: DbCallService,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
  ) {}

  private door<T>(sql: Prisma.Sql): Promise<T> {
    return this.db.result<T>(sql);
  }

  async settings() {
    return this.door<Record<string, unknown>>(Prisma.sql`SELECT om_workspace_json() AS r`);
  }

  async putSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    if (!(await this.access.isSystemAdmin())) {
      throw new ProblemException(403, 'action_forbidden', {
        detail: 'Only a System Admin sets O&M workspace.',
      });
    }
    await this.stepUp.require(auth);
    const version = parseIfMatch(ifMatch);
    const b = parse(putSettings, raw);
    const { reason, ...cfg } = b;
    return this.door<Record<string, unknown>>(Prisma.sql`
      SELECT admin_save_om_workspace(${JSON.stringify(cfg)}::jsonb, ${reason}::text, ${version}::int) AS r`);
  }

  async workspaceList() {
    return this.door<Record<string, unknown>>(Prisma.sql`SELECT om_workspace_list() AS r`);
  }

  async workspaceSwitch(raw: unknown) {
    const b = parse(switchBody, raw);
    return this.door<Record<string, unknown>>(Prisma.sql`
      SELECT om_workspace_switch(${b.project_id}::uuid) AS r`);
  }

  async siteHub(query: unknown) {
    const q = parse(siteHubQuery, query);
    return this.door<Record<string, unknown>>(Prisma.sql`
      SELECT om_site_hub(${q.project_id}::uuid, ${q.site_id}::uuid) AS r`);
  }

  async mobileDelta(query: unknown) {
    const q = parse(deltaQuery, query);
    return this.door<Record<string, unknown>>(Prisma.sql`
      SELECT om_mobile_delta(${q.project_id}::uuid, ${q.device_ref}::text, ${q.since ?? null}::timestamptz) AS r`);
  }

  async mobileAck(raw: unknown) {
    const b = parse(ackBody, raw);
    return this.door<Record<string, unknown>>(Prisma.sql`
      SELECT om_mobile_ack(${b.project_id}::uuid, ${b.device_ref}::text, ${b.acked_until}::timestamptz) AS r`);
  }

  async shareCreate(raw: unknown) {
    const b = parse(shareCreate, raw);
    return this.door<Record<string, unknown>>(Prisma.sql`
      SELECT om_share_create(${JSON.stringify(b)}::jsonb) AS r`);
  }

  async sharesList(query: unknown) {
    const q = parse(projectOnly, query);
    return this.door<Record<string, unknown>>(Prisma.sql`
      SELECT om_shares_list(${q.project_id}::uuid) AS r`);
  }

  async readinessCreate(raw: unknown) {
    const b = parse(readinessCreate, raw);
    return this.door<Record<string, unknown>>(Prisma.sql`
      SELECT om_readiness_create(${JSON.stringify(b)}::jsonb) AS r`);
  }

  async readinessDecide(id: string, raw: unknown) {
    const b = parse(readinessDecide, raw);
    return this.door<Record<string, unknown>>(Prisma.sql`
      SELECT om_readiness_decide(${id}::uuid, ${b.action}::text, ${b.reason ?? null}::text) AS r`);
  }
}
