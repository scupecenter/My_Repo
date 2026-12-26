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
import { HANDOVER_DECISIONS, HANDOVER_ITEM_KINDS, HANDOVER_TRIGGERS } from './batch-handover.rules';

const putSettings = z.object({
  reason: z.string().trim().min(3).max(1000),
  enabled: z.boolean(),
  dlp_months: z.number().int().min(1).max(120),
  hypercare_days: z.number().int().min(0).max(365),
  readiness_threshold: z.number().int().min(0).max(100),
}).strict();

const createBatch = z.object({
  code: z.string().trim().min(1).max(80),
  title: z.string().trim().min(1).max(300),
  trigger_kind: z.enum(HANDOVER_TRIGGERS),
  project_id: uuidSchema.nullish(),
  region_id: z.number().int().nullish(),
  hypercare_days: z.number().int().min(0).max(365).nullish(),
  dlp_months: z.number().int().min(1).max(120).nullish(),
  // Item 33: link to the one readiness_handover register record.
  readiness_record_id: uuidSchema.nullish(),
}).strict();

const addItems = z.object({
  items: z.array(z.object({
    item_kind: z.enum(HANDOVER_ITEM_KINDS).default('site'),
    discipline: z.enum(['CW', 'TE', 'ALL']).default('ALL'),
    site_id: uuidSchema.nullish(),
    asset_lifecycle_id: uuidSchema.nullish(),
    spare_item_id: uuidSchema.nullish(),
    spare_ref: z.string().trim().min(1).max(200).nullish(),
    quantity: z.number().positive().nullish(),
    contract_id: uuidSchema.nullish(),
    retention_hold_amount: z.number().min(0).nullish(),
    retention_currency: z.string().regex(/^[A-Z]{3}$/).nullish(),
  }).strict()).min(1).max(500),
}).strict();

const freezeDossier = z.object({
  links: z.array(z.object({
    kind: z.string().trim().min(1).max(80),
    ref: z.string().trim().min(1).max(500),
    url: z.string().trim().max(2000).nullish(),
    // Item 15: BIM_IFC link entries carry version + header sniff +
    // sha256 and are validated by the dossier guard at freeze.
    version: z.string().trim().min(1).max(80).optional(),
    header_hex: z.string().regex(/^[0-9a-fA-F]{24,128}$/).optional(),
    sha256: z.string().regex(/^[0-9a-f]{64}$/).optional(),
    signed_by: z.string().trim().min(1).max(200).optional(),
  }).strict()).max(500).default([]),
  hashes: z.array(z.object({
    ref: z.string().trim().min(1).max(500),
    sha256: z.string().regex(/^[0-9a-fA-F]{64}$/),
  }).strict()).max(500).default([]),
}).strict();

const decide = z.object({
  decision: z.enum(HANDOVER_DECISIONS),
  reason: z.string().trim().max(2000).nullish(),
  om_signoff: z.object({
    name: z.string().trim().min(3).max(300),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  }).strict().nullish(),
}).strict();

interface SettingJson {
  enabled: boolean; dlp_months: number; hypercare_days: number;
  readiness_threshold: number; version: number;
  updated_at: string | null; updated_by: string | null;
}

/**
 * Batch Handover (O&M 3/8, migration 999722). Off by default. The database
 * doors decide everything: the setting guard, per-item independent decisions
 * (ACCEPT / ACCEPT_WITH_SNAGS / REJECT with reason), frozen dossiers, PAC
 * starting DLP + operational transfer only, FAC requiring O&M sign-off and
 * zero critical CW/TE snags before contract transfer and retention release,
 * spare lines inside the batch, readiness/Go-No-Go/hypercare, audit and the
 * one idempotent Outbox. This service only validates shapes.
 */
@Injectable()
export class BatchHandoverService {
  constructor(
    private readonly db: DbCallService,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
  ) {}

  private async door<T>(sql: Prisma.Sql): Promise<T> {
    return this.db.result<T>(sql);
  }

  private async setting(): Promise<SettingJson> {
    return this.door<SettingJson>(Prisma.sql`SELECT batch_handover_json() AS r`);
  }

  private async requireSystemAdmin(): Promise<void> {
    if (!(await this.access.isSystemAdmin())) {
      throw new ProblemException(403, 'action_forbidden',
        { detail: 'Only a System Admin sets Batch Handover.' });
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
    return { ...j, updated_by };
  }

  async putSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.requireSystemAdmin();
    await this.stepUp.require(auth);
    const version = parseIfMatch(ifMatch);
    const b = parse(putSettings, raw);
    const cfg = {
      enabled: b.enabled, dlp_months: b.dlp_months,
      hypercare_days: b.hypercare_days, readiness_threshold: b.readiness_threshold,
    };
    await this.door(Prisma.sql`
      SELECT admin_save_batch_handover(${JSON.stringify(cfg)}::jsonb, ${b.reason}::text, ${version}::int) AS r`);
    return this.getSettings();
  }

  async createBatch(raw: unknown) {
    const b = parse(createBatch, raw);
    return this.door(Prisma.sql`
      SELECT handover_batch_create(${JSON.stringify(b)}::jsonb) AS r`);
  }

  async listBatches(trigger?: string) {
    return this.door(Prisma.sql`
      SELECT handover_batch_list(${trigger ?? null}::text) AS r`);
  }

  async getBatch(id: string) {
    return this.door(Prisma.sql`SELECT handover_batch_get(${id}::uuid) AS r`);
  }

  async readiness(id: string) {
    return this.door(Prisma.sql`SELECT handover_batch_readiness(${id}::uuid) AS r`);
  }

  async addItems(id: string, raw: unknown) {
    const b = parse(addItems, raw);
    return this.door(Prisma.sql`
      SELECT handover_batch_add_items(${id}::uuid, ${JSON.stringify(b.items)}::jsonb) AS r`);
  }

  async freezeDossier(itemId: string, raw: unknown) {
    const b = parse(freezeDossier, raw);
    return this.door(Prisma.sql`
      SELECT handover_dossier_freeze(${itemId}::uuid,
        ${JSON.stringify(b.links)}::jsonb, ${JSON.stringify(b.hashes)}::jsonb) AS r`);
  }

  async decide(itemId: string, raw: unknown) {
    const b = parse(decide, raw);
    return this.door(Prisma.sql`
      SELECT handover_item_decide(${itemId}::uuid, ${b.decision}::text,
        ${b.reason ?? null}::text, ${JSON.stringify(b.om_signoff ?? {})}::jsonb) AS r`);
  }
}
