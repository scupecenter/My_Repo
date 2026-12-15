import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { DbService } from '../db/db.service';
import type { AuthContext } from './auth.types';
import { StepUpService } from './step-up.service';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';

/** Where a masked field is omitted: the AI context, the BI feed, or both (migration 1843). */
export type MaskScope = 'ai' | 'feed';

export interface MaskedFieldItem { field: string; scope: 'ai' | 'feed' | 'both'; note_en: string; note_ar: string }
export interface MaskedFieldsSettingDto {
  fields: MaskedFieldItem[];
  updated_at: string | null; updated_by: { id: string; display_name: string } | null; version: number; can_edit: boolean;
}

const fieldItem = z.object({
  field: z.string().regex(/^[a-z][a-z0-9_]{0,59}$/),
  scope: z.enum(['ai', 'feed', 'both']),
  note_en: z.string().max(200).default(''),
  note_ar: z.string().max(200).default(''),
}).strict();
const putBody = z.object({
  fields: z.array(fieldItem).max(200).refine((l) => new Set(l.map((f) => `${f.field}|${f.scope}`)).size === l.length, { message: 'Each field and scope pair is listed once.' }),
  reason: z.string().trim().min(3).max(900),
}).strict();

/**
 * The one masking list (migration 1843, spec docs/spec/field-masking.md): the AI side and the BI feed read the same door,
 * masked_fields_for(scope). Masked means the field is omitted, never a placeholder. System Admin manages it in Settings;
 * no new permission key.
 */
@Injectable()
export class MaskedFieldsService {
  constructor(private readonly db: DbService, private readonly stepUp: StepUpService) {}

  /** The field codes a consumer omits, as a Set for lookups. */
  async forScope(scope: MaskScope): Promise<Set<string>> {
    const rows = await this.db.tx.$queryRaw<{ f: string[] }[]>(Prisma.sql`SELECT masked_fields_for(${scope}::text) AS f`);
    return new Set(rows[0]?.f ?? []);
  }

  async get(): Promise<MaskedFieldsSettingDto> {
    const rows = await this.db.tx.$queryRaw<{ r: MaskedFieldsSettingDto }[]>(Prisma.sql`SELECT masked_fields_state() AS r`);
    return rows[0]!.r;
  }

  async set(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<MaskedFieldsSettingDto> {
    const b = parse(putBody, raw);
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    const rows = await this.db.tx.$queryRaw<{ r: MaskedFieldsSettingDto }[]>(Prisma.sql`SELECT admin_set_masked_fields(${JSON.stringify(b.fields)}::jsonb, ${b.reason}::text, ${etag}::int) AS r`);
    return rows[0]!.r;
  }
}

/** Omits the masked fields from a dataset run: the columns and every row's keys. Masked means omitted, never a placeholder. */
export function maskRun<T extends { columns: { code: string }[]; rows: Record<string, unknown>[] }>(run: T | null, masked: Set<string>): T | null {
  if (!run || masked.size === 0) return run;
  return {
    ...run,
    columns: run.columns.filter((c) => !masked.has(c.code)),
    rows: run.rows.map((r) => {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(r)) if (!masked.has(k)) out[k] = v;
      return out;
    }),
  } as T;
}
