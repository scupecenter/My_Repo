import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { DbService } from '../db/db.service';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';

const inputSchema = z.object({ assigned: z.boolean(), reason: z.string().trim().min(1, 'reason_required').max(2000) }).strict();

/**
 * Contract 0.15.9613 (migration 9613, dismantle plan 2c): the project-wide switch `views.om_team_assigned`. While false, TE FAC (D18) shows
 * in the TE view; while true, it shows in the O&M view instead. The permission (System Admin or a delegate of settings edit), the audit and
 * the transition rules live in the database door `admin_set_om_team_assigned`.
 */
@Injectable()
export class OmTeamAssignedService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  /** GET /settings/om-team-assigned: settings view. */
  async get(): Promise<Record<string, unknown>> {
    await this.access.requireAdmin('settings', 'view');
    const r = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(Prisma.sql`SELECT om_team_assigned_json() AS j`);
    return r[0]!.j;
  }

  /** PUT /settings/om-team-assigned: a System Admin, or a delegate of settings edit for all regions; reason and If-Match; audited by the database. */
  async put(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<Record<string, unknown>> {
    void auth;
    await this.access.requireAdmin('settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const b = parse(inputSchema, raw);
    await this.db.tx.$queryRaw(Prisma.sql`SELECT admin_set_om_team_assigned(${b.assigned}::boolean, ${b.reason}::text, ${version}::int)`);
    return this.get();
  }
}
