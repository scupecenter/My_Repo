import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

const body = z.object({ reason: z.string().trim().min(3).max(1000), status_block: z.enum(['warn', 'block']) }).strict();

interface PolicyJson { status_block: 'warn' | 'block'; version: number; updated_at: string; can_edit: boolean }

/**
 * Q294 (migration 0880): what a Suspended or Blacklisted company does on new purchase requests and orders. `block` (default, as before) deactivates its party so it
 * is not offered and an order naming it is refused (party_inactive); `warn` keeps it selectable with the K2b status warning.
 *   GET /settings/company-status-policy   contractors view
 *   PUT /settings/company-status-policy   settings edit, all regions, reason, If-Match, audited
 */
@Injectable()
export class CompanyStatusPolicyService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  async get(auth: AuthContext): Promise<PolicyJson> {
    await this.access.requireModuleView(auth, 'contractors');
    const r = await this.db.tx.$queryRaw<{ j: PolicyJson }[]>(Prisma.sql`SELECT company_status_policy_json() AS j`);
    return r[0]!.j;
  }

  async put(ifMatch: string | undefined, raw: unknown): Promise<PolicyJson> {
    await this.access.requireAdmin('settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const b = parse(body, raw);
    const r = await this.db.tx.$queryRaw<{ j: PolicyJson }[]>(Prisma.sql`
      SELECT admin_set_company_status_policy(${b.status_block}::text, ${b.reason}::text, ${version}::int) AS j`);
    return r[0]!.j;
  }
}
