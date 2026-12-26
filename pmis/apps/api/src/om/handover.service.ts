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
  ENTITY_TYPES, GO_NO_GO_DECISIONS, HANDOVER_SCOPES, HANDOVER_TRIGGERS, ITEM_DECISIONS, READINESS_KINDS,
} from './handover.rules';

const reason = z.string().trim().min(3).max(1000);
const putSettings = z.object({
  reason, enabled: z.boolean(),
  dlp_alert_days: z.array(z.number().int().min(1).max(365)).min(1).max(10),
  hypercare_days: z.number().int().min(0).max(365),
  require_go_no_go: z.boolean(), require_dossier: z.boolean(),
}).strict();
const createBatch = z.object({
  site_id: uuidSchema, project_id: uuidSchema.nullish(), parent_batch_id: uuidSchema.nullish(),
  code: z.string().trim().min(1).max(60), title: z.string().trim().min(1).max(300),
  trigger_type: z.enum(HANDOVER_TRIGGERS), scope: z.enum(HANDOVER_SCOPES),
  contract_owner: z.string().trim().min(1).max(200),
  operational_custodian: z.string().trim().min(1).max(200),
  dlp_months: z.number().int().min(0).max(120).default(12),
  // Item 33: link to the one readiness_handover register record.
  readiness_record_id: uuidSchema.nullish(),
}).strict();
const addItems = z.object({
  items: z.array(z.object({
    entity_type: z.enum(ENTITY_TYPES),
    entity_id: z.string().trim().min(1).max(200),
    entity_ref: z.string().trim().min(1).max(200),
    name: z.string().trim().min(1).max(300),
    scope: z.enum(HANDOVER_SCOPES).optional(),
    asset_lifecycle_id: uuidSchema.nullish(),
  }).strict()).min(1).max(500),
}).strict();
const decideItem = z.object({
  decision: z.enum(ITEM_DECISIONS), reason,
  snag_refs: z.array(z.string().trim().min(1).max(200)).max(200).default([]),
}).strict();
const freezeDossier = z.object({
  manifest: z.array(z.object({
    label: z.string().trim().min(1).max(300),
    url: z.string().trim().min(1).max(2000),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    // Item 15: a BIM/IFC engineering document rides the frozen dossier
    // manifest (kind BIM_IFC + version + sniffed ISO-10303-21 header);
    // the database guard refuses an incomplete BIM entry at freeze.
    kind: z.string().trim().min(1).max(80).optional(),
    version: z.string().trim().min(1).max(80).optional(),
    header_hex: z.string().regex(/^[0-9a-fA-F]{24,128}$/).optional(),
    signed_by: z.string().trim().min(1).max(200).optional(),
  }).strict()).min(1).max(500),
  signed_by: z.string().trim().min(1).max(200).nullish(),
}).strict();
const readinessSave = z.object({
  kind: z.enum(READINESS_KINDS),
  checklist: z.array(z.object({
    key: z.string().trim().min(1).max(120),
    label: z.string().trim().max(300).optional(),
    state: z.enum(['PASS', 'FAIL', 'NA']),
    evidence: z.string().trim().max(2000).optional(),
  }).strict()).max(200).optional(),
  decision: z.enum(GO_NO_GO_DECISIONS).optional(),
  reason: reason.optional(),
  status: z.enum(['DRAFT', 'ACTIVE', 'EXITED']).optional(),
  hypercare_start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
  hypercare_end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
  exit_criteria: z.string().trim().max(2000).nullish(),
}).strict();
const finalize = z.object({
  reason, effective_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
}).strict();

interface SettingJson {
  enabled: boolean; dlp_alert_days: number[]; hypercare_days: number;
  require_go_no_go: boolean; require_dossier: boolean; version: number;
  updated_at: string | null; updated_by: string | null;
}

/**
 * O&M/ALM PR3 (migration 999722): PAC/DLP/FAC batch handover. Off by default
 * (`om.handover`). The database doors decide everything: project membership and the
 * readiness right, one discipline per batch (CW/TE independent), the independent
 * per-item decision with its mandatory reason, the frozen dossier, the Go/No-Go gate
 * and the atomic custody transfer for accepted items only. project_id is the site's
 * own project and is never changed here; no parallel engine, the Outbox is the one
 * existing intake. AI is proposal-only (can_execute=false); a human decides.
 */
@Injectable()
export class OmHandoverService {
  constructor(
    private readonly db: DbCallService,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
  ) {}

  private door<T>(sql: Prisma.Sql): Promise<T> { return this.db.result<T>(sql); }
  private setting(): Promise<SettingJson> {
    return this.door<SettingJson>(Prisma.sql`SELECT om_handover_json() AS r`);
  }

  async publicView() {
    const j = await this.setting();
    return {
      enabled: j.enabled, dlp_alert_days: j.dlp_alert_days, hypercare_days: j.hypercare_days,
      require_go_no_go: j.require_go_no_go, require_dossier: j.require_dossier,
    };
  }

  private async requireSystemAdmin(): Promise<void> {
    if (!(await this.access.isSystemAdmin())) {
      throw new ProblemException(403, 'action_forbidden', { detail: 'Only a System Admin sets the PAC/DLP/FAC handover.' });
    }
  }

  async getSettings() {
    await this.requireSystemAdmin();
    const j = await this.setting();
    let updated_by: { id: string; display_name: string } | null = null;
    if (j.updated_by) {
      const u = await this.db.rows<{ display_name: string }>(
        Prisma.sql`SELECT display_name FROM users WHERE id = ${j.updated_by}::uuid`);
      updated_by = { id: j.updated_by, display_name: u[0]?.display_name ?? '' };
    }
    return { ...await this.publicView(), version: j.version, updated_at: j.updated_at, updated_by };
  }

  async putSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.requireSystemAdmin();
    await this.stepUp.require(auth);
    const version = parseIfMatch(ifMatch);
    const b = parse(putSettings, raw);
    const cfg = {
      enabled: b.enabled, dlp_alert_days: b.dlp_alert_days, hypercare_days: b.hypercare_days,
      require_go_no_go: b.require_go_no_go, require_dossier: b.require_dossier,
    };
    await this.door(Prisma.sql`
      SELECT admin_save_om_handover(${JSON.stringify(cfg)}::jsonb, ${b.reason}::text, ${version}::int) AS r`);
    return this.getSettings();
  }

  async createBatch(raw: unknown) {
    const b = parse(createBatch, raw);
    return this.door(Prisma.sql`SELECT handover_batch_create(${JSON.stringify(b)}::jsonb) AS r`);
  }
  async listBatches(projectId?: string, siteId?: string) {
    return this.door(Prisma.sql`
      SELECT handover_batch_list(${projectId ?? null}::uuid, ${siteId ?? null}::uuid) AS r`);
  }
  async getBatch(id: string) {
    return this.door(Prisma.sql`SELECT handover_batch_get(${id}::uuid) AS r`);
  }
  async addItems(id: string, raw: unknown) {
    const b = parse(addItems, raw);
    return this.door(Prisma.sql`
      SELECT handover_items_add(${id}::uuid, ${JSON.stringify(b.items)}::jsonb) AS r`);
  }
  async decideItem(itemId: string, raw: unknown) {
    const b = parse(decideItem, raw);
    return this.door(Prisma.sql`
      SELECT handover_item_decide(${itemId}::uuid, ${b.decision}::text, ${b.reason}::text,
        ${JSON.stringify(b.snag_refs)}::jsonb) AS r`);
  }
  async freezeDossier(id: string, raw: unknown) {
    const b = parse(freezeDossier, raw);
    return this.door(Prisma.sql`
      SELECT handover_dossier_freeze(${id}::uuid, ${JSON.stringify(b.manifest)}::jsonb,
        ${b.signed_by ?? null}::text) AS r`);
  }
  async saveReadiness(id: string, raw: unknown) {
    const b = parse(readinessSave, raw);
    const { kind, ...payload } = b;
    return this.door(Prisma.sql`
      SELECT handover_readiness_save(${id}::uuid, ${kind}::text, ${JSON.stringify(payload)}::jsonb) AS r`);
  }
  async finalize(id: string, raw: unknown) {
    const b = parse(finalize, raw);
    return this.door(Prisma.sql`
      SELECT handover_batch_finalize(${id}::uuid, ${b.reason}::text,
        ${b.effective_date ?? null}::date) AS r`);
  }
}
