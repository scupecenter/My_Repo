import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { linkDerivePutSchema } from './link-derive.schema';

interface DeriveJson { rules: unknown[]; version: number; updated_at: string | null; updated_by: string | null }

/**
 * L1 (contract 0.15.8020): the rules that copy a field of the linked record into an empty field of the record that holds the link (setting `registers.link_derive`).
 * Every signed-in user reads them (the record form needs them); the write goes through admin_save_link_derive (admin.settings edit for all regions, reason, If-Match,
 * audited). The values to copy come from register_link_derive, under the caller's own register rights.
 */
@Injectable()
export class LinkDeriveService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private async dto(j: DeriveJson) {
    let updated_by: { id: string; display_name: string; employee_id: string | null } | null = null;
    if (j.updated_by) {
      const u = await this.db.tx.$queryRaw<{ display_name: string; employee_id: string | null }[]>`SELECT display_name, employee_id FROM users WHERE id = ${j.updated_by}::uuid`;
      updated_by = { id: j.updated_by, display_name: u[0]?.display_name ?? '', employee_id: u[0]?.employee_id?.trim() ?? null };
    }
    return { version: j.version, rules: j.rules, updated_at: j.updated_at, updated_by };
  }

  /** GET /settings/register-link-derive */
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async get(_auth: AuthContext) {
    const r = await this.db.tx.$queryRaw<{ j: DeriveJson }[]>`SELECT link_derive_json() AS j`;
    return this.dto(r[0]!.j);
  }

  /** PUT /settings/register-link-derive */
  async put(_auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const b = parse(linkDerivePutSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: DeriveJson }[]>(Prisma.sql`SELECT admin_save_link_derive(${JSON.stringify(b.rules)}::jsonb, ${b.reason}::text, ${version}::int) AS j`);
    return this.dto(r[0]!.j);
  }
}
