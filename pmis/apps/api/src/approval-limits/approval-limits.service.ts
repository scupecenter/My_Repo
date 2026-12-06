import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { approvalLimitsPutSchema } from './approval-limits.schema';

interface SettingJson {
  enabled: boolean;
  version: number;
  updated_at: string | null;
  updated_by: string | null;
}

/** GR-7c (contract 0.15.3824): the switch `approval_limits` (off by default). The write goes through admin_save_approval_limits (reason, If-Match, audit `approval_limits_update`). */
@Injectable()
export class ApprovalLimitsService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private async dto(c: SettingJson) {
    let updated_by: { id: string; display_name: string; employee_id: string | null } | null = null;
    if (c.updated_by) {
      const u = await this.db.tx.$queryRaw<{ display_name: string; employee_id: string | null }[]>`SELECT display_name, employee_id FROM users WHERE id = ${c.updated_by}::uuid`;
      updated_by = { id: c.updated_by, display_name: u[0]?.display_name ?? '', employee_id: u[0]?.employee_id?.trim() ?? null };
    }
    return { ...c, updated_by };
  }

  /** GET /settings/approval-limits */
  async getSetting() {
    await this.access.requireAdmin('admin.settings', 'view');
    const r = await this.db.tx.$queryRaw<{ j: SettingJson }[]>`SELECT approval_limits_json() AS j`;
    return this.dto(r[0]!.j);
  }

  /** PUT /settings/approval-limits */
  async putSetting(_auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const { reason, enabled } = parse(approvalLimitsPutSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: SettingJson }[]>(Prisma.sql`
      SELECT admin_save_approval_limits(${enabled}::boolean, ${reason}::text, ${version}::int) AS j`);
    return this.dto(r[0]!.j);
  }
}
