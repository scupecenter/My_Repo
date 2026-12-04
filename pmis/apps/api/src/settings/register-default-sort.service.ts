import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

const putSchema = z.object({
  reason: z.string().trim().min(3).max(1000),
  sort: z.enum(['newest', 'oldest']),
}).strict();

interface CfgJson {
  sort: 'newest' | 'oldest';
  version: number;
  updated_at: string | null;
  updated_by: string | null;
}

/**
 * SET-PROP-8 (migration 4074): the organization default sort of a register's records list (Settings > Registers > Columns).
 * Any signed-in person reads it (every records list does); the write goes through admin_save_register_default_sort
 * (System Admin or a delegation of admin.settings edit for all regions, reason, If-Match, audited). Unset is newest first.
 */
@Injectable()
export class RegisterDefaultSortService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private async dto(j: CfgJson) {
    let updated_by: { id: string; display_name: string; employee_id: string | null } | null = null;
    if (j.updated_by) {
      const u = await this.db.tx.$queryRaw<{ display_name: string; employee_id: string | null }[]>`SELECT display_name, employee_id FROM users WHERE id = ${j.updated_by}::uuid`;
      updated_by = { id: j.updated_by, display_name: u[0]?.display_name ?? '', employee_id: u[0]?.employee_id?.trim() ?? null };
    }
    return { sort: j.sort, version: j.version, updated_at: j.updated_at, updated_by };
  }

  /** GET /settings/register-default-sort */
  async get(auth: AuthContext) {
    void auth;
    const r = await this.db.tx.$queryRaw<{ j: CfgJson }[]>`SELECT register_default_sort_json() AS j`;
    return this.dto(r[0]!.j);
  }

  /** PUT /settings/register-default-sort */
  async put(_auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const b = parse(putSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: CfgJson }[]>(Prisma.sql`
      SELECT admin_save_register_default_sort(${b.sort}::text, ${b.reason}::text, ${version}::int) AS j`);
    return this.dto(r[0]!.j);
  }
}
