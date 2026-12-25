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
  CUSTODY_PHASES, CUSTODY_VERIFICATIONS, NODE_CLASSES,
  custodyShapeError, hierarchyShapeError,
} from './custody.rules';

const reason = z.string().trim().min(3).max(1000);
const discipline = z.string().trim().regex(/^[a-z][a-z0-9_]{1,40}$/).default('all');
const putSettings = z.object({
  reason,
  enabled: z.boolean(),
  hierarchy: z.object({
    max_depth: z.number().int().min(1).max(32),
    require_customer_at_root: z.boolean(),
    allow_cross_project: z.boolean(),
  }).strict(),
  custody: z.object({
    disciplines: z.array(z.string().trim().regex(/^[a-z][a-z0-9_]{1,40}$/)).min(1).max(50),
    require_evidence: z.boolean(),
    allow_backdating: z.boolean(),
    default_phase: z.enum(CUSTODY_PHASES),
    legacy_state: z.enum(CUSTODY_VERIFICATIONS),
  }).strict(),
  roles: z.object({
    allow_dynamic: z.boolean(),
    // The escalation guards are not switchable off; the door refuses false too.
    forbid_admin_escalation: z.literal(true),
    forbid_break_glass: z.literal(true),
  }).strict(),
}).strict();
const hierarchySet = z.object({
  parent_site_id: uuidSchema.nullish(),
  node_class: z.enum(NODE_CLASSES).nullish(),
  customer_id: uuidSchema.nullish(),
  verify: z.boolean().default(false),
  reason,
}).strict();
const custodyRecord = z.object({
  discipline,
  contract_owner_party_id: uuidSchema.nullish(),
  operational_custody_party_id: uuidSchema.nullish(),
  custody_phase: z.enum(CUSTODY_PHASES).default('DELIVERY'),
  verification: z.enum(CUSTODY_VERIFICATIONS).default('LEGACY_UNVERIFIED'),
  effective_at: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/).nullish(),
  evidence_ref: z.string().trim().min(1).max(500).nullish(),
  supersedes_id: uuidSchema.nullish(),
  reason,
}).strict();

interface OmSettings {
  enabled: boolean;
  version: number;
  hierarchy: { max_depth: number; require_customer_at_root: boolean; allow_cross_project: boolean };
  custody: {
    disciplines: string[]; require_evidence: boolean; allow_backdating: boolean;
    default_phase: string; legacy_state: string;
  };
  roles: { allow_dynamic: boolean; forbid_admin_escalation: boolean; forbid_break_glass: boolean };
}

function shapeRefused(code: string): never {
  throw new ProblemException(422, 'validation_failed', {
    detail: `O&M hierarchy/custody shape refused: ${code}.`,
  });
}

/**
 * O&M/ALM PR2 (migration 999721): Site Hub hierarchy (parent/root/node_class/
 * customer_id to external_parties of type customer) and the append-only
 * custody_transfers ledger keyed by (site_id, discipline) with both axes
 * (contract owner, operational custody); latest row per key is the state.
 * Off by default (`om.enabled`); the database doors decide everything.
 * sites.project_id is never changed, no parallel table, FORCE RLS in the
 * migration, AI proposal-only (can_execute=false, human decides).
 */
@Injectable()
export class OmCustodyService {
  constructor(
    private readonly db: DbCallService,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
  ) {}

  private door<T>(sql: Prisma.Sql): Promise<T> { return this.db.result<T>(sql); }
  private setting(): Promise<OmSettings> {
    return this.door<OmSettings>(Prisma.sql`SELECT om_settings_json() AS r`);
  }

  async publicView() {
    const j = await this.setting();
    return { enabled: j.enabled, hierarchy: j.hierarchy, custody: j.custody, roles: j.roles };
  }

  private async requireSystemAdmin(): Promise<void> {
    if (!(await this.access.isSystemAdmin())) {
      throw new ProblemException(403, 'action_forbidden', {
        detail: 'Only a System Admin sets O&M hierarchy and custody.',
      });
    }
  }

  async getSettings() {
    await this.requireSystemAdmin();
    const j = await this.setting();
    return { ...await this.publicView(), version: j.version };
  }

  async putSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.requireSystemAdmin();
    await this.stepUp.require(auth);
    const version = parseIfMatch(ifMatch);
    const b = parse(putSettings, raw);
    const cfg = {
      enabled: b.enabled, hierarchy: b.hierarchy, custody: b.custody, roles: b.roles,
    };
    await this.door(Prisma.sql`
      SELECT admin_save_om_settings(${JSON.stringify(cfg)}::jsonb, ${b.reason}::text,
        ${version}::int) AS r`);
    return this.getSettings();
  }

  async hierarchy(siteId: string) {
    return this.door(Prisma.sql`SELECT om_site_hierarchy_json(${siteId}::uuid) AS r`);
  }

  async setHierarchy(siteId: string, raw: unknown) {
    const b = parse(hierarchySet, raw);
    const err = hierarchyShapeError({
      site_id: siteId, parent_site_id: b.parent_site_id ?? null,
      node_class: b.node_class ?? null, customer_id: b.customer_id ?? null, verify: b.verify,
    });
    if (err) shapeRefused(err);
    return this.door(Prisma.sql`
      SELECT om_site_hierarchy_set(${siteId}::uuid, ${b.parent_site_id ?? null}::uuid,
        ${b.node_class ?? null}::text, ${b.customer_id ?? null}::uuid,
        ${b.verify}::boolean, ${b.reason}::text) AS r`);
  }

  async custodyState(siteId: string, disc?: string) {
    const d = parse(discipline, disc ?? 'all');
    return this.door(Prisma.sql`
      SELECT om_custody_state_json(${siteId}::uuid, ${d}::text) AS r`);
  }

  async recordCustody(siteId: string, raw: unknown) {
    const b = parse(custodyRecord, raw);
    const cfg = await this.setting();
    const err = custodyShapeError(b, cfg.custody.disciplines, cfg.custody.require_evidence);
    if (err) shapeRefused(err);
    return this.door(Prisma.sql`
      SELECT om_custody_transfer_record(${siteId}::uuid, ${b.discipline}::text,
        ${b.contract_owner_party_id ?? null}::uuid,
        ${b.operational_custody_party_id ?? null}::uuid,
        ${b.custody_phase}::text, ${b.verification}::text,
        ${b.effective_at ?? null}::timestamptz, ${b.evidence_ref ?? null}::text,
        ${b.supersedes_id ?? null}::uuid, ${b.reason}::text) AS r`);
  }

  async custodyHistory(siteId: string, disc?: string) {
    const d = disc ? parse(discipline, disc) : null;
    return this.door(Prisma.sql`
      SELECT om_custody_history_json(${siteId}::uuid, ${d}::text) AS r`);
  }
}
