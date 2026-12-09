import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

const KEYS = ['copy_link', 'skip_link', 'peek_keys', 'filter_folders', 'table_options', 'chart_png', 'totals_row', 'remember_scroll'] as const;
const putBody = z.object({
  values: z.object(Object.fromEntries(KEYS.map((k) => [k, z.boolean().optional()]))).strict(),
  reason: z.string().trim().min(3).max(1000),
}).strict();

export interface ComfortDefaultsDto {
  values: Record<(typeof KEYS)[number], boolean>;
  updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
  version: number;
  can_edit: boolean;
}

/**
 * Admin default of the comfort switches (migration 0876, setting ui.comfort_defaults). Everyone signed in reads it; the screens use it when a person has not chosen for their own device.
 * Only a System Admin changes it, with a reason, a step-up and If-Match, and the database audits it (comfort_defaults_update). No data, mail or permission changes.
 */
@Injectable()
export class ComfortDefaultsService {
  constructor(private readonly db: DbService, private readonly stepUp: StepUpService) {}

  private async one(sql: Prisma.Sql): Promise<ComfortDefaultsDto> {
    const rows = await this.db.tx.$queryRaw<{ r: ComfortDefaultsDto }[]>(sql);
    return rows[0]!.r;
  }

  get(): Promise<ComfortDefaultsDto> {
    return this.one(Prisma.sql`SELECT comfort_defaults_state() AS r`);
  }

  async set(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<ComfortDefaultsDto> {
    const b = parse(putBody, raw);
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    return this.one(Prisma.sql`SELECT admin_set_comfort_defaults(${JSON.stringify(b.values)}::jsonb, ${b.reason}::text, ${etag}::int) AS r`);
  }
}
