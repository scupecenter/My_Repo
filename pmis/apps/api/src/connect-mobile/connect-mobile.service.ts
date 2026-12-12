import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { StepUpService } from '../auth/step-up.service';
import type { AuthContext } from '../auth/auth.types';
import { parseIfMatch } from '../common/etag';
import { mapDbError } from '../common/db-errors';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

// Connect Mobile (migration 9732, contract 0.15.9732): the store-prep switch of the Connect Mobile module, behind
// mobile.features (off by default). Settings only in this slice; the wrappers themselves are static assets.

const featuresBody = z.object({
  reason: z.string().trim().min(3).max(500),
  value: z.record(z.string(), z.unknown()),
}).strict();

@Injectable()
export class ConnectMobileService {
  constructor(private readonly db: DbService, private readonly stepUp: StepUpService) {}

  async featuresState(): Promise<Record<string, unknown>> {
    try {
      const rows = await this.db.tx.$queryRaw<{ r: Record<string, unknown> }[]>`SELECT mobile_features_state() AS r`;
      return rows[0]!.r;
    } catch (e) {
      throw mapDbError(e) ?? e;
    }
  }

  async setFeatures(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(featuresBody, raw);
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    try {
      const rows = await this.db.tx.$queryRaw<{ r: Record<string, unknown> }[]>(
        Prisma.sql`SELECT admin_set_mobile_features(${JSON.stringify(b.value)}::jsonb, ${b.reason}::text, ${etag}::int) AS r`);
      return rows[0]!.r;
    } catch (e) {
      throw mapDbError(e) ?? e;
    }
  }
}
