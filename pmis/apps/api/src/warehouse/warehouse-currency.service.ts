import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

const putBody = z.object({ code: z.string().trim().regex(/^[A-Z]{3}$/, 'A three-letter code (ISO 4217), such as LYD or USD.'), reason: z.string().trim().min(3).max(1000) }).strict();

export interface WarehouseCurrencyStateDto {
  code: string;
  updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
  version: number;
  can_edit: boolean;
}

/**
 * The warehouse currency (migration 3823, contract 0.15.3823): the three-letter code (ISO 4217, default LYD) labelling the unit cost and the stock value of
 * the valuation (1497) everywhere they show. It converts nothing. Everyone reads the state; only a System Admin changes it, with a reason, a step-up and
 * If-Match, and the database audits it (wh_currency_update).
 */
@Injectable()
export class WarehouseCurrencyService {
  constructor(private readonly db: DbService, private readonly stepUp: StepUpService) {}

  private async state(sql: Prisma.Sql): Promise<WarehouseCurrencyStateDto> {
    const rows = await this.db.tx.$queryRaw<{ r: WarehouseCurrencyStateDto }[]>(sql);
    return rows[0]!.r;
  }

  get(): Promise<WarehouseCurrencyStateDto> {
    return this.state(Prisma.sql`SELECT wh_currency_state() AS r`);
  }

  async set(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<WarehouseCurrencyStateDto> {
    const b = parse(putBody, raw);
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    return this.state(Prisma.sql`SELECT admin_set_wh_currency(${b.code}::text, ${b.reason}::text, ${etag}::int) AS r`);
  }
}
