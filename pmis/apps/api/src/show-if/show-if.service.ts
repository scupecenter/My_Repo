import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { mapDbError } from '../common/db-errors';
import { parseIfMatch } from '../common/etag';
import { ProblemException } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';

type Json = Record<string, unknown>;

const reason = z.string().trim().min(3).max(1000);
const fieldRef = z.string().min(1).max(60);
/** The rule of a Site Master column or a site custom field: conditions on other columns of the same row or site, and the viewer roles. No record states (there are none). */
const rule = z.object({
  when: z.array(z.object({ field: fieldRef, op: z.enum(['eq', 'ne', 'in', 'filled', 'empty']), value: z.union([z.string().max(2000), z.number(), z.boolean(), z.array(z.union([z.string().max(200), z.number()])).max(50)]).optional() }).strict()).max(10).optional(),
  roles: z.array(z.string().min(1).max(100)).min(1).max(30).optional(),
}).strict();
const body = z.object({ rule: rule.nullable(), reason }).strict();

/**
 * UX-4: the display-only show-if rule of the Site Master columns and the site custom fields (migration 4760). The database decides who may write (System Admin or an
 * all-regions delegate of `fields` edit), checks the rule, the version and the reason, and writes the audit row. The server never reads a rule for validation, rights,
 * saving or export; GET /show-if only hands the rules to the screens.
 */
@Injectable()
export class ShowIfService {
  constructor(private readonly db: DbService) {}

  private async door<T>(sql: Prisma.Sql): Promise<T> {
    await this.db.tx.$executeRaw`SAVEPOINT show_if_set`;
    try {
      const rows = await this.db.tx.$queryRaw<{ r: T | null }[]>(sql);
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT show_if_set`;
      return (rows[0]?.r ?? {}) as T;
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const p = mapDbError(e);
      if (!p) throw e;
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT show_if_set`;
      throw p;
    }
  }

  private version(ifMatch: string | undefined): number | null {
    return ifMatch === undefined || ifMatch.trim() === '' ? null : parseIfMatch(ifMatch);
  }

  rules(): Promise<{ master: Json; custom: Json }> {
    return this.door<{ master: Json; custom: Json }>(Prisma.sql`SELECT show_if_rules_json() AS r`);
  }

  setMaster(rawOrd: string, ifMatch: string | undefined, raw: unknown): Promise<Json> {
    const ord = /^[0-9]{1,4}$/.test(rawOrd) ? Number(rawOrd) : NaN;
    if (!Number.isInteger(ord) || ord < 1 || ord > 1000) throw new ProblemException(404, 'not_found', { detail: 'No such Site Master column.' });
    const b = parse(body, raw);
    return this.door<Json>(Prisma.sql`SELECT admin_master_col_show_if_set(${ord}::integer, ${JSON.stringify(b.rule)}::jsonb, ${b.reason}::text, ${this.version(ifMatch)}::integer) AS r`);
  }

  setCustom(rawId: string, ifMatch: string | undefined, raw: unknown): Promise<Json> {
    const id = parse(uuidSchema, rawId);
    const b = parse(body, raw);
    return this.door<Json>(Prisma.sql`SELECT admin_field_show_if_set(${id}::uuid, ${JSON.stringify(b.rule)}::jsonb, ${b.reason}::text, ${this.version(ifMatch)}::integer) AS r`);
  }
}
