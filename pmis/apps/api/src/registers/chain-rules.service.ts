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
const code = z.string().regex(/^[a-z][a-z0-9_]{0,40}$/);
const body = z.object({
  reason: z.string().trim().min(3).max(1000),
  rows: z.array(z.object({
    register_key: z.string().regex(/^[a-z][a-z_]{1,30}$/), target_register: z.string().regex(/^[a-z][a-z_]{1,30}$/),
    record_type: z.string().trim().max(40).nullable().optional(),
    prefill: z.record(code, code).optional(),
    sort_order: z.number().int().min(0).max(100000).optional(), is_active: z.boolean().optional(),
  }).strict()).max(60),
}).strict();

/**
 * REG-PROP-8 (migration 4116): "on approval, open a prefilled draft in another register" (NCR closed to readiness, acceptance approved to handover,
 * receipt posted to invoice match), the rows are edited in Settings. The opening itself is folded into the approval trigger reg_link_fills_apply (drafts
 * only, one per source record and rule, audited; a failing rule never blocks the approval). Rules ship inactive. Read: Settings view. Write: admin.settings edit.
 */
@Injectable()
export class ChainRulesService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private async door(sql: Prisma.Sql): Promise<Json> {
    await this.db.tx.$executeRaw`SAVEPOINT chain_rules`;
    try {
      const rows = await this.db.tx.$queryRaw<{ r: Json }[]>(sql);
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT chain_rules`;
      return rows[0]?.r ?? {};
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const p = mapDbError(e);
      if (!p) throw e;
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT chain_rules`;
      throw p;
    }
  }

  async list(auth: AuthContext): Promise<Json> {
    await this.access.requireModuleView(auth, 'admin.settings');
    return this.door(Prisma.sql`SELECT register_chain_rules_json() AS r`);
  }

  async save(ifMatch: string | undefined, raw: unknown): Promise<Json> {
    await this.access.requireAdmin('admin.settings', 'edit');
    const b = parse(body, raw);
    const v = ifMatch === undefined || ifMatch.trim() === '' ? null : parseIfMatch(ifMatch);
    return this.door(Prisma.sql`SELECT admin_save_register_chain_rules(${JSON.stringify(b.rows)}::jsonb, ${b.reason}::text, ${v}::int) AS r`);
  }
}
