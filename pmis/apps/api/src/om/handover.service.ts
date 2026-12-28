import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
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
  ENTITY_TYPES, GO_NO_GO_DECISIONS, HANDOVER_SCOPES, HANDOVER_TRIGGERS, ITEM_DECISIONS, PM_TEMPLATE_PRIORITIES, READINESS_KINDS,
} from './handover.rules';

const reason = z.string().trim().min(3).max(1000);
const putSettings = z.object({
  reason, enabled: z.boolean(),
  dlp_alert_days: z.array(z.number().int().min(1).max(365)).min(1).max(10),
  dlp_months: z.number().int().min(1).max(120),
  hypercare_days: z.number().int().min(0).max(365),
  readiness_threshold: z.number().int().min(0).max(100),
  require_go_no_go: z.boolean(), require_dossier: z.boolean(),
  create_assets: z.boolean().default(false), create_pm_plans: z.boolean().default(false),
}).strict();
const pmTemplate = z.object({
  id: uuidSchema.optional(),
  asset_type: z.string().trim().min(1).max(120),
  title: z.string().trim().min(3).max(200),
  interval_days: z.number().int().min(1).max(3650),
  priority: z.enum(PM_TEMPLATE_PRIORITIES).default('P3'),
  skills: z.array(z.string().trim().min(1).max(80)).max(50).default([]),
  checklist: z.array(z.record(z.string(), z.unknown())).max(200).default([]),
  active: z.boolean().default(true),
}).strict();
const createBatch = z.object({
  site_id: uuidSchema, project_id: uuidSchema.nullish(), parent_batch_id: uuidSchema.nullish(),
  code: z.string().trim().min(1).max(60), title: z.string().trim().min(1).max(300),
  trigger_type: z.enum(HANDOVER_TRIGGERS), scope: z.enum(HANDOVER_SCOPES),
  contract_owner: z.string().trim().min(1).max(200),
  operational_custodian: z.string().trim().min(1).max(200),
  dlp_months: z.number().int().min(0).max(120).default(12),
  // Item 33: link to the one readiness_handover register record.
  // Item 33: mandatory readiness_handover register link, from the screen.
  readiness_record_id: uuidSchema,
  hypercare_days: z.number().int().min(0).max(365).nullish(),
}).strict();
const addItems = z.object({
  items: z.array(z.object({
    item_kind: z.enum(['site', 'spare']).default('site'),
    entity_type: z.enum(ENTITY_TYPES).optional(),
    entity_id: z.string().trim().min(1).max(200).optional(),
    entity_ref: z.string().trim().min(1).max(200).optional(),
    name: z.string().trim().min(1).max(300).optional(),
    scope: z.enum(HANDOVER_SCOPES).optional(),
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
const decideItem = z.object({
  decision: z.enum(ITEM_DECISIONS), reason,
  snag_refs: z.array(z.string().trim().min(1).max(200)).max(200).default([]),
  om_signoff: z.object({
    name: z.string().trim().min(3).max(300),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  }).strict().nullish(),
}).strict();
const freezeDossier = z.object({
  manifest: z.array(z.object({
    label: z.string().trim().min(1).max(300),
    url: z.string().trim().min(1).max(2000),
    // Server-derived when content_base64 is uploaded; a client-supplied
    // hash is only a cross-check and must match the uploaded bytes.
    sha256: z.string().regex(/^[0-9a-f]{64}$/).optional(),
    content_base64: z.string().min(1).max(14_000_000).optional(),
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
  enabled: boolean; dlp_alert_days: number[]; dlp_months: number; hypercare_days: number;
  readiness_threshold: number;
  require_go_no_go: boolean; require_dossier: boolean;
  create_assets: boolean; create_pm_plans: boolean; version: number;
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
      enabled: j.enabled, dlp_alert_days: j.dlp_alert_days, dlp_months: j.dlp_months,
      hypercare_days: j.hypercare_days, readiness_threshold: j.readiness_threshold,
      require_go_no_go: j.require_go_no_go, require_dossier: j.require_dossier,
      create_assets: j.create_assets, create_pm_plans: j.create_pm_plans,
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
      enabled: b.enabled, dlp_alert_days: b.dlp_alert_days, dlp_months: b.dlp_months,
      hypercare_days: b.hypercare_days, readiness_threshold: b.readiness_threshold,
      require_go_no_go: b.require_go_no_go, require_dossier: b.require_dossier,
      create_assets: b.create_assets, create_pm_plans: b.create_pm_plans,
    };
    await this.door(Prisma.sql`
      SELECT admin_save_om_handover(${JSON.stringify(cfg)}::jsonb, ${b.reason}::text, ${version}::int) AS r`);
    return this.getSettings();
  }

  async createBatch(raw: unknown) {
    const b = parse(createBatch, raw);
    return this.door(Prisma.sql`SELECT handover_batch_create_om(${JSON.stringify(b)}::jsonb) AS r`);
  }
  async listBatches(projectId?: string, siteId?: string) {
    return this.door(Prisma.sql`
      SELECT handover_batch_list(${projectId ?? null}::uuid, ${siteId ?? null}::uuid) AS r`);
  }
  async getBatch(id: string) {
    return this.door(Prisma.sql`SELECT handover_batch_get_om(${id}::uuid) AS r`);
  }
  async addItems(id: string, raw: unknown) {
    const b = parse(addItems, raw);
    return this.door(Prisma.sql`
      SELECT handover_items_add(${id}::uuid, ${JSON.stringify(b.items)}::jsonb) AS r`);
  }
  async decideItem(itemId: string, raw: unknown) {
    const b = parse(decideItem, raw);
    return this.door(Prisma.sql`
      SELECT handover_item_decide_om(${itemId}::uuid, ${b.decision}::text, ${b.reason}::text,
        ${JSON.stringify(b.snag_refs)}::jsonb, ${JSON.stringify(b.om_signoff ?? {})}::jsonb) AS r`);
  }
  async freezeDossier(id: string, raw: unknown) {
    const parsed = parse(freezeDossier, raw);
    // BIM/IFC upload: the server sniffs the ISO-10303-21 header and hashes
    // the uploaded bytes itself; client sha256/header_hex are cross-checks
    // only and a mismatch is refused. Bytes never reach the database.
    const manifest = parsed.manifest.map((e) => {
      const { content_base64, ...entry } = e;
      if (!content_base64) {
        if (!entry.sha256) {
          throw new ProblemException(422, 'validation_failed',
            { detail: 'Each dossier entry needs an uploaded file or its SHA-256.' });
        }
        return entry;
      }
      const bytes = Buffer.from(content_base64, 'base64');
      if (bytes.length === 0 || bytes.toString('base64').replace(/=+$/, '')
          !== content_base64.replace(/\s/g, '').replace(/=+$/, '')) {
        throw new ProblemException(422, 'validation_failed',
          { detail: 'content_base64 is not valid base64.' });
      }
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      const header_hex = bytes.subarray(0, 32).toString('hex');
      if (entry.sha256 && entry.sha256 !== sha256) {
        throw new ProblemException(422, 'validation_failed',
          { detail: 'Uploaded bytes do not match the supplied SHA-256.' });
      }
      if (entry.header_hex && !header_hex.startsWith(entry.header_hex.toLowerCase())) {
        throw new ProblemException(422, 'validation_failed',
          { detail: 'Uploaded bytes do not match the supplied header sniff.' });
      }
      if ((entry.kind ?? '').toUpperCase() === 'BIM_IFC'
          && !header_hex.startsWith('49534f2d31303330332d3231')) {
        throw new ProblemException(422, 'validation_failed',
          { detail: 'BIM_IFC upload is not an IFC file (ISO-10303-21 header missing).' });
      }
      return { ...entry, sha256, header_hex };
    });
    const b = { ...parsed, manifest };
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
  /** AUTO-11: PM templates CRUD + handover-assets retry door. */
  async listPmTemplates() {
    return this.door(Prisma.sql`SELECT om_pm_template_list() AS r`);
  }
  async savePmTemplate(raw: unknown) {
    const b = parse(pmTemplate, raw);
    return this.door(Prisma.sql`SELECT om_pm_template_save(${JSON.stringify(b)}::jsonb) AS r`);
  }
  async deletePmTemplate(id: string) {
    return this.door(Prisma.sql`SELECT om_pm_template_delete(${id}::uuid) AS r`);
  }
  /** GET /om/handover/pm-plan-shape (AUTO-11, 12935): live om_pm_plans shape
   * and any required column the handover door cannot fill. */
  async pmPlanShape() {
    const rows = await this.db.rows<{ j: unknown }>(
      Prisma.sql`SELECT handover_pm_plan_shape_json() AS j`,
    ).catch(() => [{ j: { present: false, blocking_required: [] } }]);
    return rows[0]?.j ?? { present: false, blocking_required: [] };
  }

  async applyHandoverAssets(id: string) {
    return this.door(Prisma.sql`SELECT handover_assets_apply(${id}::uuid) AS r`);
  }
  async finalize(id: string, raw: unknown) {
    const b = parse(finalize, raw);
    return this.door(Prisma.sql`
      SELECT handover_batch_finalize(${id}::uuid, ${b.reason}::text,
        ${b.effective_date ?? null}::date) AS r`);
  }
}
