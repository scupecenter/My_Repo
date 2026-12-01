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
const choice = z.object({ table: z.enum(['company_contacts']), key: z.string().min(1).max(200), choice: z.enum(['keep', 'duplicate']) }).strict();
const resolutions = z.array(choice).max(100);
const pair = z.object({ keep: uuid, duplicate: uuid, resolutions: z.string().max(40000).optional() }).strict();
const body = z.object({ keep: uuid, duplicate: uuid, reason: z.string().trim().min(3).max(1000), resolutions: resolutions.optional() }).strict();

/** The preview carries the resolutions as a JSON string in the query. */
function queryResolutions(raw: string | undefined): z.infer<typeof resolutions> {
  if (!raw) return [];
  let v: unknown;
  try { v = JSON.parse(raw); } catch { throw new ProblemException(422, 'validation_failed', { detail: 'resolutions must be JSON.', errors: [{ path: '/resolutions', code: 'invalid' }] }); }
  return parse(resolutions, v);
}

/**
 * Extra item 6, companies part (migration 1084): merge a duplicate company (an external party) into the one that stays. The preview is read only (counts of what moves and
 * what stays, the primary-contact clash, and the conflicts that make the merge refuse); the merge moves the rows, hides the duplicate with merged_into_party_id and audits
 * the counts. Nothing is deleted. System Admin only.
 */
@Injectable()
export class CompanyMergeService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private async door(sql: Prisma.Sql): Promise<Json> {
    await this.db.tx.$executeRaw`SAVEPOINT company_merge`;
    try {
      const rows = await this.db.tx.$queryRaw<{ r: Json }[]>(sql);
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT company_merge`;
      return rows[0]?.r ?? {};
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const p = mapDbError(e);
      if (!p) throw e;
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT company_merge`;
      throw p;
    }
  }

  async preview(_auth: AuthContext, q: unknown): Promise<Json> {
    await this.access.requireAdmin('admin.settings', 'edit');
    const b = parse(pair, q);
    return this.door(Prisma.sql`SELECT company_merge_preview(${b.keep}::uuid, ${b.duplicate}::uuid, ${JSON.stringify(queryResolutions(b.resolutions))}::jsonb) AS r`);
  }

  async merge(raw: unknown): Promise<Json> {
    await this.access.requireAdmin('admin.settings', 'edit');
    const b = parse(body, raw);
    return this.door(Prisma.sql`SELECT admin_merge_companies(${b.keep}::uuid, ${b.duplicate}::uuid, ${b.reason}::text, ${JSON.stringify(b.resolutions ?? [])}::jsonb) AS r`);
  }
}
