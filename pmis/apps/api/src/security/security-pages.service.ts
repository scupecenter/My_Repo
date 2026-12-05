import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

const putBody = z.object({
  allowed_role_ids: z.array(z.string().uuid()).max(200),
  reason: z.string().trim().min(3).max(1000),
}).strict();

export interface SecurityPagesAccessDto {
  may_view: boolean;
}

export interface SecurityRoleAccessDto {
  roles: { id: string; code: string; name_en: string; name_ar: string | null; allowed: boolean }[];
  updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
  version: number;
  can_edit: boolean;
}

/**
 * N-050 (migration 0893): the security settings pages open only for a System Admin, a settings editor, or a holder of an
 * allowed role (the setting security.settings_roles, empty by default). The database checks again in
 * app_may_view_security_settings and admin_set_security_settings_roles; a bug here cannot widen anyone's rights.
 */
@Injectable()
export class SecurityPagesService {
  constructor(private readonly db: DbService, private readonly stepUp: StepUpService) {}

  /** GET /settings/security-pages-access: may_view only, for every signed-in user (the web hides the Security tab on it). */
  async access(): Promise<SecurityPagesAccessDto> {
    const rows = await this.db.tx.$queryRaw<{ j: SecurityPagesAccessDto }[]>(Prisma.sql`SELECT security_pages_access() AS j`);
    return rows[0]!.j;
  }

  /** GET /settings/security-role-access: the configuration screen (admin read; the database refuses everyone else). */
  async get(): Promise<SecurityRoleAccessDto> {
    const rows = await this.db.tx.$queryRaw<{ j: SecurityRoleAccessDto }[]>(Prisma.sql`SELECT security_settings_roles_state() AS j`);
    return rows[0]!.j;
  }

  /** PUT /settings/security-role-access (System Admin only, step-up, If-Match, reason, audited in the database). */
  async set(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<SecurityRoleAccessDto> {
    const b = parse(putBody, raw);
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    const rows = await this.db.tx.$queryRaw<{ j: SecurityRoleAccessDto }[]>(
      Prisma.sql`SELECT admin_set_security_settings_roles(${b.allowed_role_ids}::uuid[], ${b.reason}::text, ${etag}::int) AS j`);
    return rows[0]!.j;
  }
}
