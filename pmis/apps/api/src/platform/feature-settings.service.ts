import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import type { StepUpService } from '../auth/step-up.service';
import { mapDbError } from '../common/db-errors';
import { DoorService } from './db-door';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import type { DbService } from '../db/db.service';

/** The feature-switch write body every surface settings door takes. */
export const featuresBody = z.object({
  reason: z.string().trim().min(3).max(500),
  value: z.record(z.string(), z.unknown()),
}).strict();

/**
 * One owner for the feature-switch settings pair (jscpd wave 3):
 * read the whole shape with version, write it with a reason, a
 * step-up and If-Match through the owning database door, mapping
 * database errors the same way. Each surface keeps its door names
 * and any extra gate before the read.
 */
export abstract class FeatureSettingsService extends DoorService {
  protected constructor(
    db: DbService,
    protected readonly stepUp: StepUpService,
    private readonly cfg: {
      stateSql: Prisma.Sql;
      saveSql: (value: Record<string, unknown>, reason: string, etag: number | null) => Prisma.Sql;
    },
  ) {
    super(db);
  }

  protected async featureState(): Promise<Record<string, unknown>> {
    try {
      const rows = await this.db.tx.$queryRaw<{ r: Record<string, unknown> }[]>(this.cfg.stateSql);
      return rows[0]!.r;
    } catch (e) {
      throw mapDbError(e) ?? e;
    }
  }

  async setSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(featuresBody, raw);
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    try {
      const rows = await this.db.tx.$queryRaw<{ r: Record<string, unknown> }[]>(
        this.cfg.saveSql(b.value, b.reason, etag));
      return rows[0]!.r;
    } catch (e) {
      throw mapDbError(e) ?? e;
    }
  }
}
