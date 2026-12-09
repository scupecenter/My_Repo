import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { mapDbError } from '../common/db-errors';
import { parseIfMatch } from '../common/etag';
import { ProblemException } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

type Json = Record<string, unknown>;
const saveBody = z.object({
  jobs: z.array(z.object({ code: z.string().regex(/^[a-z][a-z0-9_]{1,60}$/), is_active: z.boolean() }).strip()).max(100),
  reason: z.string().trim().min(3).max(1000),
  version: z.number().int().min(0).optional(), can_edit: z.boolean().optional(),
}).strict();
const engineBody = z.object({ engine: z.boolean(), reason: z.string().trim().min(3).max(1000), version: z.number().int().min(0).optional() }).strict();

/**
 * FR-8 (migration 1097): the scheduler registry. Every signed-in user reads it; only the System Admin or an all-regions delegate of
 * admin.settings switches a tick on or off, with a reason, the ETag and the audit (the database decides). A tick is never added or deleted.
 */
@Injectable()
export class JobRegistryService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private async door(sql: Prisma.Sql): Promise<Json> {
    await this.db.tx.$executeRaw`SAVEPOINT job_registry`;
    try {
      const rows = await this.db.tx.$queryRaw<{ r: Json | null }[]>(sql);
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT job_registry`;
      return rows[0]?.r ?? {};
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const p = mapDbError(e);
      if (!p) throw e;
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT job_registry`;
      throw p;
    }
  }

  list(): Promise<Json> {
    return this.door(Prisma.sql`SELECT job_registry_json() AS r`);
  }

  async save(ifMatch: string | undefined, raw: unknown): Promise<Json> {
    const b = parse(saveBody, raw);
    await this.access.requireAdmin('settings', 'edit');
    const v = ifMatch === undefined || ifMatch.trim() === '' ? (b.version ?? null) : parseIfMatch(ifMatch);
    return this.door(Prisma.sql`SELECT admin_save_job_registry(${JSON.stringify(b.jobs)}::jsonb, ${b.reason}::text, ${v}::int) AS r`);
  }

  /** ENG-25 (migration 3060): the shared job engine switch, same permission as the registry; the database audits it (job_engine_update). */
  async setEngine(ifMatch: string | undefined, raw: unknown): Promise<Json> {
    const b = parse(engineBody, raw);
    await this.access.requireAdmin('settings', 'edit');
    const v = ifMatch === undefined || ifMatch.trim() === '' ? (b.version ?? null) : parseIfMatch(ifMatch);
    return this.door(Prisma.sql`SELECT admin_save_job_engine(${b.engine}::boolean, ${b.reason}::text, ${v}::int) AS r`);
  }

  async settingsRegistry(auth: AuthContext): Promise<Json> {
    await this.access.requireAnyModuleView(auth, ['admin.settings']);
    return this.door(Prisma.sql`SELECT settings_registry_json() AS r`);
  }
}
