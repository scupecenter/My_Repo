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
import { OM_DECISIONS, OM_DISCIPLINES, OM_TRIGGERS } from './om-core.rules';
import {
  ASSET_CLASSES, ASSET_CRITICALITIES, assetIdentityShapeError,
  cmdbBlastRadius, cmdbTree, type CmdbAsset,
} from './asset-cmdb.rules';

const putSettings = z.object({
  reason: z.string().trim().min(3).max(1000),
  enabled: z.boolean(),
  default_transfer_trigger: z.enum(['PAC', 'HOTO', 'FAC']),
  default_dlp_months: z.number().int().min(1).max(120),
  dlp_expiry_alert_days: z.array(z.number().int().min(0).max(365)).max(10),
  fac_requires_zero_critical_snags: z.boolean(),
  auto_route_dlp_fault_to_contractor: z.boolean(),
  enable_customer_sites_hierarchy: z.boolean(),
}).strict();

const batchItem = z.object({
  site_id: uuidSchema,
  discipline: z.enum(OM_DISCIPLINES),
  item_type: z.enum(['SITE', 'SPARE_PART']).default('SITE'),
  spare_ref: z.string().trim().min(1).max(200).nullish(),
  open_critical_snags: z.number().int().min(0).max(100000).default(0),
  quantity: z.number().min(0).nullish(),
  dlp_status: z.enum(['UNKNOWN', 'ACTIVE', 'EXPIRED']).nullish(),
  links: z.array(z.unknown()).max(200).default([]),
}).strict();

const createBatch = z.object({
  title: z.string().trim().min(1).max(300),
  trigger_type: z.enum(OM_TRIGGERS).nullish(),
  project_id: uuidSchema.nullish(),
  contract_id: uuidSchema.nullish(),
  items: z.array(batchItem).min(1).max(500),
}).strict();

const decideBatch = z.object({
  // Explicit O&M sign-off only; deciding never signs automatically.
  om_signoff: z.boolean().default(false),
  decisions: z.array(z.object({
    item_id: uuidSchema,
    decision: z.enum(OM_DECISIONS),
    reject_reason: z.string().trim().min(3).max(1000).nullish(),
  }).strict()).min(1).max(500),
}).strict();

const reasonBody = z.object({ reason: z.string().trim().min(3).max(1000) }).strict();

const assetIdentity = z.object({
  warehouse_serial_id: uuidSchema.nullish(),
  parent_asset_id: uuidSchema.nullish(),
  asset_class: z.enum(ASSET_CLASSES).nullish(),
  criticality: z.enum(ASSET_CRITICALITIES).nullish(),
  reason: z.string().trim().min(3).max(1000),
}).strict();

interface SettingJson {
  enabled: boolean;
  default_transfer_trigger: string;
  default_dlp_months: number;
  dlp_expiry_alert_days: number[];
  fac_requires_zero_critical_snags: boolean;
  auto_route_dlp_fault_to_contractor: boolean;
  enable_customer_sites_hierarchy: boolean;
  version: number;
  updated_at: string | null;
  updated_by: string | null;
}

/**
 * O&M core (migration 999721): dual custody + Batch Handover over the
 * existing Site Hub, contracts, external parties and Warehouse. Off by
 * default. The database doors decide everything: the setting guard, site
 * rights in region, project membership, independent per-item decisions,
 * the atomic confirm (accepted items only), frozen dossiers, append-only
 * custody history, audit and the one Outbox. sites.project_id never
 * changes; no parallel register, table or engine is introduced.
 */
@Injectable()
export class OmCoreService {
  constructor(
    private readonly db: DbCallService,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
  ) {}

  private async door<T>(sql: Prisma.Sql): Promise<T> {
    return this.db.result<T>(sql);
  }

  private async setting(): Promise<SettingJson> {
    return this.door<SettingJson>(Prisma.sql`SELECT om_core_json() AS r`);
  }

  /** What the screens need (any signed-in user): the switch and defaults. */
  async publicView() {
    const j = await this.setting();
    return {
      enabled: j.enabled,
      default_transfer_trigger: j.default_transfer_trigger,
      default_dlp_months: j.default_dlp_months,
      dlp_expiry_alert_days: j.dlp_expiry_alert_days,
      fac_requires_zero_critical_snags: j.fac_requires_zero_critical_snags,
      auto_route_dlp_fault_to_contractor: j.auto_route_dlp_fault_to_contractor,
      enable_customer_sites_hierarchy: j.enable_customer_sites_hierarchy,
    };
  }

  private async dto(j: SettingJson) {
    let updated_by: { id: string; display_name: string } | null = null;
    if (j.updated_by) {
      const u = await this.db.rows<{ display_name: string }>(
        Prisma.sql`SELECT display_name FROM users WHERE id = ${j.updated_by}::uuid`);
      updated_by = { id: j.updated_by, display_name: u[0]?.display_name ?? '' };
    }
    return { ...await this.publicView(), version: j.version, updated_at: j.updated_at, updated_by };
  }

  private async requireSystemAdmin(): Promise<void> {
    if (!(await this.access.isSystemAdmin())) {
      throw new ProblemException(403, 'action_forbidden', { detail: 'Only a System Admin sets the O&M core.' });
    }
  }

  async getSettings() {
    await this.requireSystemAdmin();
    return this.dto(await this.setting());
  }

  async putSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.requireSystemAdmin();
    await this.stepUp.require(auth);
    const version = parseIfMatch(ifMatch);
    const b = parse(putSettings, raw);
    const cfg = {
      enabled: b.enabled,
      default_transfer_trigger: b.default_transfer_trigger,
      default_dlp_months: b.default_dlp_months,
      dlp_expiry_alert_days: b.dlp_expiry_alert_days,
      fac_requires_zero_critical_snags: b.fac_requires_zero_critical_snags,
      auto_route_dlp_fault_to_contractor: b.auto_route_dlp_fault_to_contractor,
      enable_customer_sites_hierarchy: b.enable_customer_sites_hierarchy,
    };
    const j = await this.door<SettingJson>(Prisma.sql`
      SELECT admin_save_om_core(${JSON.stringify(cfg)}::jsonb, ${b.reason}::text, ${version}::int) AS r`);
    return this.dto(j);
  }

  /** Send: submit a handover batch (sites/disciplines and spare parts). */
  async createBatch(raw: unknown) {
    const b = parse(createBatch, raw);
    return this.door(Prisma.sql`
      SELECT om_handover_batch_create(${JSON.stringify(b)}::jsonb) AS r`);
  }

  /** Review: independent ACCEPT / ACCEPT_WITH_SNAGS / REJECT per item. */
  async decideBatch(id: string, raw: unknown) {
    const b = parse(decideBatch, raw);
    return this.door(Prisma.sql`
      SELECT om_handover_batch_decide(${id}::uuid, ${JSON.stringify(b.decisions)}::jsonb,
        ${b.om_signoff}::boolean) AS r`);
  }

  /** Confirm: atomic custody transfer for accepted items only, idempotent. */
  async confirmBatch(id: string, raw: unknown) {
    const b = parse(reasonBody, raw);
    return this.door(Prisma.sql`
      SELECT om_handover_batch_confirm(${id}::uuid, ${b.reason}::text) AS r`);
  }

  async getBatch(id: string) {
    return this.door(Prisma.sql`SELECT om_handover_batch_get(${id}::uuid) AS r`);
  }

  /** CMDB (items 16+34): asset tree of one site over asset_lifecycle,
   * parents before children, cycles reported by the one graph engine. */
  async cmdb(siteId: string) {
    const j = await this.door<{ site_id: string; assets: Record<string, unknown>[]; unmatched: unknown }>(
      Prisma.sql`SELECT asset_cmdb_json(${siteId}::uuid) AS r`);
    const assets = (j.assets ?? []).map((a) => ({
      id: String(a.id), parentAssetId: (a.parent_asset_id as string | null) ?? null,
      siteId: (a.site_id as string | null) ?? null,
      warehouseSerialId: (a.warehouse_serial_id as string | null) ?? null,
      assetClass: (a.asset_class as string | null) ?? null,
      criticality: (a.criticality as CmdbAsset['criticality']) ?? null,
    }));
    return { ...j, tree: cmdbTree(assets) };
  }

  /** Assign asset identity (site/serial/parent/class/criticality) through
   * the one asset_cmdb_assign door; asset_class is a closed vocabulary. */
  async assignAssetIdentity(siteId: string, assetId: string, raw: unknown) {
    const b = parse(assetIdentity, raw);
    const err = assetIdentityShapeError({
      asset_id: assetId, site_id: siteId,
      warehouse_serial_id: b.warehouse_serial_id ?? null,
      parent_asset_id: b.parent_asset_id ?? null,
      asset_class: b.asset_class ?? null, criticality: b.criticality ?? null,
    });
    if (err) {
      throw new ProblemException(422, 'validation_failed', {
        detail: `Asset identity shape refused: ${err}.`,
      });
    }
    return this.door(Prisma.sql`
      SELECT asset_cmdb_assign(${assetId}::uuid, ${siteId}::uuid,
        ${b.warehouse_serial_id ?? null}::uuid, ${b.parent_asset_id ?? null}::uuid,
        ${b.asset_class ?? null}::text, ${b.criticality ?? null}::text,
        ${b.reason}::text) AS r`);
  }

  /** Blast Radius (item 34): every descendant affected by one asset. */
  async cmdbBlastRadius(siteId: string, assetId: string) {
    const j = await this.cmdb(siteId);
    const assets = (j.assets ?? []).map((a) => ({
      id: String(a.id), parentAssetId: (a.parent_asset_id as string | null) ?? null,
      siteId: (a.site_id as string | null) ?? null,
      warehouseSerialId: (a.warehouse_serial_id as string | null) ?? null,
      assetClass: (a.asset_class as string | null) ?? null,
      criticality: (a.criticality as CmdbAsset['criticality']) ?? null,
    }));
    return { site_id: siteId, asset_id: assetId, affected: cmdbBlastRadius(assets, assetId) };
  }
}
