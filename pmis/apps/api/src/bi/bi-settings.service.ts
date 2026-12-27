import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { parseIfMatch } from '../common/etag';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';
import { BI_PACKAGE, BI_TOOL_TEMPLATES } from './bi-package';

const putBody = z.object({
  enabled: z.boolean(),
  row_cap: z.number().int().min(100).max(5000),
  owner_ids: z.array(uuidSchema).max(20),
  reason: z.string().trim().min(3).max(900),
}).strict();

// Point 33 (BI only): a dataset key is a plain dotted identifier
// (reports.weekly_status). Spaces, slashes or other characters would be
// silently renamed by the OData layer, so they are refused here and in the
// database door; a key appears once.
export const BI_DATASET_KEY_RE = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$/;
const odataPutBody = z.object({
  datasets: z.array(z.string().trim().min(1).max(100).regex(BI_DATASET_KEY_RE, 'A dataset key like reports.weekly_status.'))
    .max(200)
    .refine((ds) => new Set(ds).size === ds.length, 'Every dataset key appears once.'),
  reason: z.string().trim().min(3).max(900),
}).strict();

export interface BiOdataSettingDto {
  datasets: string[]; updated_at: string | null; updated_by: { id: string; display_name: string } | null; version: number; can_edit: boolean;
}

export interface BiFeedSettingDto {
  enabled: boolean; row_cap: number; owner_ids: string[]; owners: { id: string; display_name: string; employee_id: string | null }[];
  updated_at: string | null; updated_by: { id: string; display_name: string } | null; version: number; can_edit: boolean;
}

/** Settings > Data > BI feed (migration 1701): the switch, the owner accounts and the row cap. System Admin only (the database door checks), a reason and a fresh step-up to change. */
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
    const rows = await this.db.tx.$queryRaw<{ r: BiFeedSettingDto }[]>(Prisma.sql`SELECT admin_set_bi_feed(${b.enabled}::boolean, ${b.row_cap}::int,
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
/** Package catalogue + Report Center row (tab 3, OFF by default). */
  async report(): Promise<unknown> {
    const rows = await this.db.tx.$queryRaw<{ r: unknown }[]>(Prisma.sql`SELECT bi_report_json() AS r`);
    return { package: BI_PACKAGE, tools: BI_TOOL_TEMPLATES, report: rows[0]?.r ?? null };
  }

  /** Full delete of the BI OData connection (row removed, not blanked). */
  async deleteOdata(auth: AuthContext, raw: unknown): Promise<unknown> {
    await this.stepUp.require(auth);
    const b = parse(z.object({ reason: z.string().trim().min(3).max(900) }).strict(), raw);
    const rows = await this.db.tx.$queryRaw<{ r: unknown }[]>(
      Prisma.sql`SELECT bi_odata_delete(${b.reason}::text) AS r`);
    return rows[0]!.r;
  }
}
