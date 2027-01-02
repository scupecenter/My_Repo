import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { parseIfMatch } from '../common/etag';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';

const putBody = z.object({
  enabled: z.boolean(),
  row_cap: z.number().int().min(100).max(5000),
  daily_calls: z.number().int().min(0).max(100000),
  owner_ids: z.array(uuidSchema).max(20),
  reason: z.string().trim().min(3).max(900),
}).strict();

const odataPutBody = z.object({
  datasets: z.array(z.string().trim().min(1).max(100)).max(200),
  reason: z.string().trim().min(3).max(900),
}).strict();

const tombstonesPutBody = z.object({
  enabled: z.boolean(),
  retention_days: z.number().int().min(0),
  reason: z.string().trim().min(3).max(900),
}).strict();

const tombstonesListQuery = z.object({
  dataset: z.string().regex(/^[a-z][a-z0-9_.:-]{0,79}$/).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(50),
  offset: z.coerce.number().int().min(0).default(0),
}).strict();

export interface BiOdataSettingDto {
  datasets: string[]; updated_at: string | null; updated_by: { id: string; display_name: string } | null; version: number; can_edit: boolean;
}

export interface BiTombstonesSettingDto {
  enabled: boolean; retention_days: number;
  updated_at: string | null; updated_by: { id: string; display_name: string } | null; version: number; can_edit: boolean;
}

export interface BiTombstoneRow {
  id: number; dataset: string; row_key: string; is_global: boolean; region_id: number | null; deleted_at: string;
}

export interface BiTombstonesListDto {
  total: number; limit: number; offset: number; items: BiTombstoneRow[];
  counts: { dataset: string; n: number; oldest: string; newest: string }[];
  /** Advisory only, present only for a caller holding ai.view: the AI never executes (can_execute=false) and a human decides (HITL). */
  ai_advisory: { can_execute: false; hitl: true; findings: string[] } | null;
}

export interface BiFeedSettingDto {
  enabled: boolean; row_cap: number; daily_calls: number; owner_ids: string[]; owners: { id: string; display_name: string; employee_id: string | null }[];
  updated_at: string | null; updated_by: { id: string; display_name: string } | null; version: number; can_edit: boolean;
}

/** Settings > Data > BI feed (migrations 1701, 1821): the switch, the owner accounts, the row cap and the daily call budget. System Admin only (the database door checks), a reason and a fresh step-up to change. */
@Injectable()
export class BiSettingsService {
  constructor(private readonly db: DbService, private readonly stepUp: StepUpService) {}

  async get(): Promise<BiFeedSettingDto> {
    const rows = await this.db.tx.$queryRaw<{ r: BiFeedSettingDto }[]>(Prisma.sql`SELECT bi_feed_state() AS r`);
    return rows[0]!.r;
  }

  async set(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<BiFeedSettingDto> {
    const b = parse(putBody, raw);
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    const rows = await this.db.tx.$queryRaw<{ r: BiFeedSettingDto }[]>(Prisma.sql`SELECT admin_set_bi_feed(${b.enabled}::boolean, ${b.row_cap}::int, ${b.daily_calls}::int,
      ${b.owner_ids}::uuid[], ${b.reason}::text, ${etag}::int) AS r`);
    return rows[0]!.r;
  }

  /** ERP-SET-Odata-001 (migration 9789): the per-dataset OData allowlist (empty = every dataset off). Same System Admin gate, reason, If-Match and step-up as the feed itself. */
  async getOdata(): Promise<BiOdataSettingDto> {
    const rows = await this.db.tx.$queryRaw<{ r: BiOdataSettingDto }[]>(Prisma.sql`SELECT bi_odata_state() AS r`);
    return rows[0]!.r;
  }

  async setOdata(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<BiOdataSettingDto> {
    await this.stepUp.require(auth);
    const b = parse(odataPutBody, raw);
    const etag = parseIfMatch(ifMatch);
    const rows = await this.db.tx.$queryRaw<{ r: BiOdataSettingDto }[]>(Prisma.sql`SELECT bi_odata_settings_save(${JSON.stringify(b.datasets)}::jsonb, ${b.reason}::text, ${etag}::int) AS r`);
    return rows[0]!.r;
  }

  /** The tombstone wiring (migration 202701021315, table 1842): recording switch and retention (0 = keep forever). Same System Admin gate, reason, If-Match and step-up as the feed itself. */
  async getTombstones(): Promise<BiTombstonesSettingDto> {
    const rows = await this.db.tx.$queryRaw<{ r: BiTombstonesSettingDto }[]>(Prisma.sql`SELECT bi_tombstones_state() AS r`);
    return rows[0]!.r;
  }

  async setTombstones(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<BiTombstonesSettingDto> {
    await this.stepUp.require(auth);
    const b = parse(tombstonesPutBody, raw);
    const etag = parseIfMatch(ifMatch);
    const rows = await this.db.tx.$queryRaw<{ r: BiTombstonesSettingDto }[]>(Prisma.sql`SELECT bi_tombstones_settings_save(${b.enabled}::boolean, ${b.retention_days}::int, ${b.reason}::text, ${etag}::int) AS r`);
    return rows[0]!.r;
  }

  /** The admin tombstone list (newest first) with per-dataset counts, under the caller's region RLS. The advisory is deterministic over those counts and is only attached for a caller holding ai.view; it proposes, never executes. */
  async listTombstones(rawQuery: unknown): Promise<BiTombstonesListDto> {
    const q = parse(tombstonesListQuery, rawQuery ?? {});
    const rows = await this.db.tx.$queryRaw<{ r: Omit<BiTombstonesListDto, 'ai_advisory'> }[]>(
      Prisma.sql`SELECT bi_tombstones_admin_list(${q.dataset ?? null}::text, ${q.limit}::int, ${q.offset}::int) AS r`);
    const list = rows[0]!.r;
    const can = await this.db.tx.$queryRaw<{ ok: boolean }[]>(
      Prisma.sql`SELECT public.app_has_permission(public.app_actor(), 'ai', 'view'::"PermissionAction") AS ok`);
    if (!can[0]?.ok) return { ...list, ai_advisory: null };
    const cfg = await this.getTombstones();
    const findings: string[] = [];
    if (!cfg.enabled) findings.push('Tombstone recording is off: deletions since it was switched off reach BI clients only through a full read. Switch it on in Settings > Data > BI feed to resume incremental deletions.');
    if (cfg.enabled && cfg.retention_days === 0) findings.push('Retention keeps tombstones forever (retention_days=0): incremental clients can catch up from any watermark. Set a positive retention only when every client reads more often than that window.');
    if (cfg.retention_days > 0) findings.push(`Retention purges tombstones older than ${cfg.retention_days} days in the daily job: a client whose watermark is older than that must do a full read.`);
    for (const c of list.counts) findings.push(`Dataset ${c.dataset} carries ${c.n} tombstone(s), oldest ${c.oldest}, newest ${c.newest}; its ${c.dataset}__deletes companion serves them under region RLS.`);
    if (list.counts.length === 0) findings.push('No tombstones are recorded yet: the pmo_portfolio__deletes companion answers empty until a site is deleted or a source records one through the signed bi_feed job.');
    return { ...list, ai_advisory: { can_execute: false, hitl: true, findings } };
  }
}
