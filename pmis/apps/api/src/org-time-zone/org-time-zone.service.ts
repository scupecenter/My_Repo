import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { applyOrgTimeZone } from '../schedules/job-hours';
import { orgTimeZonePutSchema } from './org-time-zone.schema';

interface ZoneJson {
  time_zone: string;
  default: string;
  version: number;
  updated_at: string | null;
  updated_by: string | null;
}

/**
 * SET-PROP-1 (contract 0.15.4873): Settings > Data > Time zone. The organisation time zone is the setting `calc.timezone` (default Africa/Tripoli, the zone used before). The database
 * functions, the nightly job timers, the day counts and the date filters all read it, so a save moves them together. Both doors need admin.settings. Own reason, If-Match and audit row.
 */
@Injectable()
export class OrgTimeZoneService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
  ) {}

  private async dto(c: ZoneJson) {
    let updated_by: { id: string; display_name: string; employee_id: string | null } | null = null;
    if (c.updated_by) {
      const u = await this.db.tx.$queryRaw<{ display_name: string; employee_id: string | null }[]>`SELECT display_name, employee_id FROM users WHERE id = ${c.updated_by}::uuid`;
      updated_by = { id: c.updated_by, display_name: u[0]?.display_name ?? '', employee_id: u[0]?.employee_id?.trim() ?? null };
    }
    return { ...c, updated_by };
  }

  /** GET /settings/time-zone */
  async get() {
    await this.access.requireAdmin('admin.settings', 'view');
    const r = await this.db.tx.$queryRaw<{ j: ZoneJson }[]>`SELECT org_time_zone_json() AS j`;
    return this.dto(r[0]!.j);
  }

  /** PUT /settings/time-zone */
  async put(_auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const { reason, time_zone } = parse(orgTimeZonePutSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: ZoneJson }[]>(Prisma.sql`
      SELECT admin_save_org_time_zone(${time_zone}::text, ${reason}::text, ${version}::int) AS j`);
    applyOrgTimeZone(r[0]!.j.time_zone);
    return this.dto(r[0]!.j);
  }
}
