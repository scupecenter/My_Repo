import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { mapDbError } from '../common/db-errors';
import { ProblemException } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

type Json = Record<string, unknown>;
const uuid = z.string().uuid();
const pair = z.object({ keep: uuid, duplicate: uuid }).strict();
const body = z.object({ keep: uuid, duplicate: uuid, reason: z.string().trim().min(3).max(1000) }).strict();

/**
 * Extra item 6 (migration 0821): merge a duplicate site into the site that stays. The preview is read only (counts of what moves and what stays, and the conflicts that
 * make the merge refuse); the merge moves the records, hides the duplicate with merged_into_site_id and audits the counts. Nothing is deleted. System Admin only.
 */
@Injectable()
export class SiteMergeService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private async door(sql: Prisma.Sql): Promise<Json> {
    await this.db.tx.$executeRaw`SAVEPOINT site_merge`;
    try {
      const rows = await this.db.tx.$queryRaw<{ r: Json }[]>(sql);
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT site_merge`;
      return rows[0]?.r ?? {};
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const p = mapDbError(e);
      if (!p) throw e;
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT site_merge`;
      throw p;
    }
  }

  async preview(_auth: AuthContext, q: unknown): Promise<Json> {
    await this.access.requireAdmin('admin.settings', 'edit');
    const b = parse(pair, q);
    return this.door(Prisma.sql`SELECT site_merge_preview(${b.keep}::uuid, ${b.duplicate}::uuid) AS r`);
  }

  async merge(raw: unknown): Promise<Json> {
    await this.access.requireAdmin('admin.settings', 'edit');
    const b = parse(body, raw);
    return this.door(Prisma.sql`SELECT admin_merge_sites(${b.keep}::uuid, ${b.duplicate}::uuid, ${b.reason}::text) AS r`);
  }
}
