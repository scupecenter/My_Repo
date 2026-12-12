import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

const putBody = z.object({
  on: z.boolean(),
  text_en: z.string().max(200).default(''),
  text_ar: z.string().max(200).default(''),
  reason: z.string().trim().min(3).max(1000),
}).strict();

export interface TrainingModeDto {
  on: boolean;
  text_en: string;
  text_ar: string;
  updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
  version: number;
  can_edit: boolean;
}

/**
 * Training mode banner (migration 0829, setting ui.training_mode; N-095, a reading to confirm with the owner). Everyone signed in reads it (the banner); only a System Admin
 * changes it, with a reason, a step-up and If-Match, and the database audits it (training_mode_update). It changes nothing else: no data, mail or permission.
 */
@Injectable()
export class TrainingModeService {
  constructor(private readonly db: DbService, private readonly stepUp: StepUpService) {}

  private async one(sql: Prisma.Sql): Promise<TrainingModeDto> {
    const rows = await this.db.tx.$queryRaw<{ r: TrainingModeDto }[]>(sql);
    return rows[0]!.r;
  }

  get(): Promise<TrainingModeDto> {
    return this.one(Prisma.sql`SELECT training_mode_state() AS r`);
  }

  async set(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<TrainingModeDto> {
    const b = parse(putBody, raw);
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    return this.one(Prisma.sql`SELECT admin_set_training_mode(${b.on}::boolean, ${b.text_en}::text, ${b.text_ar}::text, ${b.reason}::text, ${etag}::int) AS r`);
  }
}
