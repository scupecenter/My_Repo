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
import {
  OM_ACTIONS, OM_DOMAINS, OM_KINDS, OM_SEVERITIES, OM_STATUSES, omSlaValid,
} from './om-operations.rules';

const slaHours = z.object({
  response: z.number().positive().max(8760),
  restore: z.number().positive().max(8760),
}).strict();
const putSettings = z.object({
  reason: z.string().trim().min(3).max(1000),
  enabled: z.boolean(),
  sla_hours: z.object({ PM: slaHours, CM: slaHours, EM: slaHours }).strict(),
  dispatch: z.object({
    auto_assign: z.boolean(),
    require_custody_scope: z.boolean(),
  }).strict(),
  ai: z.object({ can_execute: z.literal(false) }).strict(),
}).strict();
const createFault = z.object({
  project_id: uuidSchema,
  site_id: uuidSchema.nullish(),
  contractor_record_id: uuidSchema.nullish(),
  custody_holder_id: uuidSchema.nullish(),
  kind: z.enum(OM_KINDS),
  domain: z.enum(OM_DOMAINS),
  severity: z.enum(OM_SEVERITIES).default('major'),
  title: z.string().trim().min(1).max(200),
  description: z.string().max(4000).nullish(),
  asset_ref: z.string().trim().min(1).max(200).nullish(),
}).strict();
const transition = z.object({
  action: z.enum(OM_ACTIONS),
  contractor_record_id: uuidSchema.nullish(),
  custody_holder_id: uuidSchema.nullish(),
  assigned_to: uuidSchema.nullish(),
  note: z.string().max(1000).nullish(),
}).strict();
const listQuery = z.object({
  project_id: uuidSchema,
  status: z.enum(OM_STATUSES).optional(),
  kind: z.enum(OM_KINDS).optional(),
}).strict();

/**
 * O&M operations (999741, PR5). Off by default. The database doors decide
 * everything: project membership, custody scope, the PM/CM/EM state machine,
 * SLA stamps, audit and Outbox. This service only validates shapes.
 * Dependency: O&M core PR1-PR4 are not on main yet; this builds on the
 * existing projects/sites/contractors/settings/Outbox contracts only.
 */
@Injectable()
export class OmOperationsService {
  constructor(
    private readonly db: DbCallService,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
  ) {}

  private door<T>(sql: Prisma.Sql): Promise<T> {
    return this.db.result<T>(sql);
  }

  async settings() {
    return this.door<Record<string, unknown>>(Prisma.sql`SELECT om_operations_json() AS r`);
  }

  async putSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    if (!(await this.access.isSystemAdmin())) {
      throw new ProblemException(403, 'action_forbidden', {
        detail: 'Only a System Admin sets O&M operations.',
      });
    }
    await this.stepUp.require(auth);
    const version = parseIfMatch(ifMatch);
    const b = parse(putSettings, raw);
    if (!omSlaValid(b.sla_hours)) {
      throw new ProblemException(422, 'validation_failed', {
        detail: 'Restore hours must be at least response hours for PM, CM and EM.',
      });
    }
    const cfg = {
      enabled: b.enabled, sla_hours: b.sla_hours, dispatch: b.dispatch, ai: b.ai,
    };
    return this.door<Record<string, unknown>>(Prisma.sql`
      SELECT admin_save_om_operations(${JSON.stringify(cfg)}::jsonb, ${b.reason}::text, ${version}::int) AS r`);
  }

  async createFault(raw: unknown) {
    const b = parse(createFault, raw);
    return this.door<Record<string, unknown>>(Prisma.sql`
      SELECT om_fault_create(${JSON.stringify(b)}::jsonb) AS r`);
  }

  async listFaults(query: unknown) {
    const q = parse(listQuery, query);
    return this.door<Record<string, unknown>>(Prisma.sql`
      SELECT om_fault_list(${q.project_id}::uuid, ${q.status ?? null}::text, ${q.kind ?? null}::text) AS r`);
  }

  async transitionFault(id: string, raw: unknown) {
    const b = parse(transition, raw);
    const { action, ...input } = b;
    return this.door<Record<string, unknown>>(Prisma.sql`
      SELECT om_fault_transition(${id}::uuid, ${action}::text, ${JSON.stringify(input)}::jsonb) AS r`);
  }

  async faultEvents(id: string) {
    return this.door<Record<string, unknown>>(Prisma.sql`
      SELECT om_fault_events_list(${id}::uuid) AS r`);
  }
}
