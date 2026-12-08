import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { mapDbError } from '../common/db-errors';
import { ProblemException } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

type Json = Record<string, unknown>;
const uuid = z.string().uuid();
const choice = z.object({ table: z.enum(['task_instances', 'baseline_entries']), key: z.string().min(1).max(200), choice: z.enum(['keep', 'duplicate', 'progress', 'newest']) }).strict();
const resolutions = z.array(choice).max(5000);
const pair = z.object({ keep: uuid, duplicate: uuid, resolutions: z.string().max(400000).optional() }).strict();
const body = z.object({ keep: uuid, duplicate: uuid, reason: z.string().trim().min(3).max(1000), resolutions: resolutions.optional() }).strict();

/** The preview carries the resolutions as a JSON string in the query. */
function queryResolutions(raw: string | undefined): z.infer<typeof resolutions> {
  if (!raw) return [];
  let v: unknown;
  try { v = JSON.parse(raw); } catch { throw new ProblemException(422, 'validation_failed', { detail: 'resolutions must be JSON.', errors: [{ path: '/resolutions', code: 'invalid' }] }); }
  return parse(resolutions, v);
}

/**
 * Extra item 6 (migration 0823): merge a duplicate site into the site that stays. The preview is read only (counts of what moves and what stays, and the conflicts that
 * make the merge refuse); the merge moves the records, hides the duplicate with merged_into_site_id and audits the counts. Nothing is deleted. System Admin, or a holder of templates edit while imports.merge allows it (3994).
 * make the merge refuse); the merge moves the records, hides the duplicate with merged_into_site_id and audits the counts. Nothing is deleted. System Admin, or a holder of templates edit while imports.merge allows it (0935).
 */
@Injectable()
export class SiteMergeService {
  constructor(private readonly db: DbService) {}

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

  /** 3994: the System Admin, or a holder of templates edit while the setting imports.merge allows it (merge_allowed). */
  private async allow(): Promise<void> {
    const r = await this.db.tx.$queryRaw<{ ok: boolean }[]>(Prisma.sql`SELECT merge_allowed() AS ok`);
    if (r[0]?.ok !== true) throw new ProblemException(403, 'action_forbidden', { detail: 'Merging sites needs the System Admin or, when the setting allows it, templates edit.' });
  }

  /** GET /settings/site-merge/log (3994): who merged which duplicate into which site, and when. */
  async log(): Promise<Json> {
    return this.door(Prisma.sql`SELECT site_merge_log(50) AS r`);
  }

  /** 0935: the System Admin, or a holder of templates edit while the setting imports.merge allows it (merge_allowed). */
  /** GET /settings/site-merge/log (0935): who merged which duplicate into which site, and when. */
  async preview(_auth: AuthContext, q: unknown): Promise<Json> {
    await this.allow();
    const b = parse(pair, q);
    return this.door(Prisma.sql`SELECT site_merge_preview(${b.keep}::uuid, ${b.duplicate}::uuid, ${JSON.stringify(queryResolutions(b.resolutions))}::jsonb) AS r`);
  }

  async merge(raw: unknown): Promise<Json> {
    await this.allow();
  /** 9342 (#3463): the merge needs step-up; the DB raises step_up_required, answered with the session's own method. */
  async merge(auth: AuthContext, raw: unknown): Promise<Json> {
    const b = parse(body, raw);
    try {
      return await this.door(Prisma.sql`SELECT admin_merge_sites(${b.keep}::uuid, ${b.duplicate}::uuid, ${b.reason}::text, ${JSON.stringify(b.resolutions ?? [])}::jsonb) AS r`);
    } catch (e) {
      if (e instanceof ProblemException && e.code === 'step_up_required') {
        throw new ProblemException(401, 'step_up_required', { detail: 'Confirm your password to continue.', step_up_method: auth.session.authMethod === 'local' ? 'password' : 'm365' });
      }
      throw e;
    }
  }
}
