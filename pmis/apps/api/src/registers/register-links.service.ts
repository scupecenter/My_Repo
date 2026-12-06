import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import { mapDbError } from '../common/db-errors';
import { parseIfMatch } from '../common/etag';
import { ProblemException } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

type Json = Record<string, unknown>;
const key = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/);
const linkBody = z.object({
  from_register: key, field: key, to_register: key,
  enforce: z.boolean().optional(), required_before_submit: z.boolean().optional(), same_site: z.boolean().optional(), enabled: z.boolean().optional(),
}).strip();
// N-030: PUT accepts what GET returns. `version` and `can_edit` of the GET answer may stay in the body: `can_edit` is ignored, `version` is the
// precondition when no If-Match header is sent (the header wins). Any other unknown key is still refused.
const saveBody = z.object({
  links: z.array(linkBody).max(300), reason: z.string().trim().min(3).max(1000),
  version: z.number().int().min(0).optional(), can_edit: z.boolean().optional(),
}).strict();

/**
 * Migration 0713: Settings > Register links, on the D60 table `register_links`. Every signed-in user reads it (the record form needs it to draw
 * the pickers); only the System Admin or an all-regions delegate of `settings` edits it, with a reason, the ETag and the audit (the database decides).
 */
@Injectable()
export class RegisterLinksService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private async door(sql: Prisma.Sql): Promise<Json> {
    await this.db.tx.$executeRaw`SAVEPOINT reg_links`;
    try {
      const rows = await this.db.tx.$queryRaw<{ r: Json | null }[]>(sql);
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT reg_links`;
      return rows[0]?.r ?? {};
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const p = mapDbError(e);
      if (!p) throw e;
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT reg_links`;
      throw p;
    }
  }

  list(): Promise<Json> {
    return this.door(Prisma.sql`SELECT register_link_catalogue() AS r`);
  }

  /** Dry run for switching `required_before_submit` on: how many open drafts of the register the rule would block. Admin settings right; read only. */
  async requiredPreview(rawRegister: unknown, rawField: unknown): Promise<Json> {
    const register = parse(key, rawRegister);
    const field = parse(key, rawField);
    await this.access.requireAdmin('settings', 'edit');
    const r = await this.door(Prisma.sql`SELECT jsonb_build_object('would_block', register_link_required_preview(${register}::text, ${field}::text)) AS r`);
    return { from_register: register, field, ...r };
  }

  async save(ifMatch: string | undefined, raw: unknown): Promise<Json> {
    const b = parse(saveBody, raw);
    await this.access.requireAdmin('settings', 'edit');
    const v = ifMatch === undefined || ifMatch.trim() === '' ? (b.version ?? null) : parseIfMatch(ifMatch);
    return this.door(Prisma.sql`SELECT admin_register_link_catalogue_save(${JSON.stringify(b.links)}::jsonb, ${b.reason}::text, ${v}::int) AS r`);
  }
}
