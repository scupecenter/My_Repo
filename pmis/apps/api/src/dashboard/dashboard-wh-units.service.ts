import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { DbService } from '../db/db.service';

/**
 * PX-07 WH Complete Units (D72): project-wide, so the dashboard filters are not read. Needs the dashboard and the warehouse view grants; the caller's own regions
 * still apply inside the database (wh_site_need_lines), so no access is widened.
 */
@Injectable()
export class DashboardWhUnitsService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  async get(_auth: AuthContext) {
    await this.access.requireRegions('dashboard', 'view');
    await this.access.requireRegions('warehouse', 'view');
    const rows = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(Prisma.sql`SELECT dash_wh_units() AS j`);
    return rows[0]!.j;
  }
}
