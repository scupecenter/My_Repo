import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { StepUpService } from '../auth/step-up.service';
import type { AuthContext } from '../auth/auth.types';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

const putSchema = z.object({ reason: z.string().trim().min(3).max(1000), enabled: z.boolean() }).strict();

interface StateJson {
  enabled: boolean;
  updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
  version: number;
  can_edit: boolean;
}

/**
 * 5146 (contract 0.15.5146, gap 28 of the links and relations review 2026-12-03): the switch for an optional site on a weekly status
 * update (setting `status.site_link`, off by default). Every signed-in user reads the state (the form needs it); the write needs a
 * System Admin or an all-regions delegate of admin.settings, a reason, step-up and If-Match, audited as status_site_link_update.
 */
@Injectable()
export class StatusSiteLinkService {
  constructor(private readonly db: DbService, private readonly stepUp: StepUpService) {}

  /** GET /settings/status-site-link */
  async get(): Promise<StateJson> {
    const r = await this.db.tx.$queryRaw<{ j: StateJson }[]>(Prisma.sql`SELECT status_site_link_state() AS j`);
    return r[0]!.j;
  }

  /** PUT /settings/status-site-link */
  async put(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<StateJson> {
    await this.stepUp.require(auth);
    const version = parseIfMatch(ifMatch);
    const b = parse(putSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: StateJson }[]>(Prisma.sql`
      SELECT admin_set_status_site_link(${b.enabled}::boolean, ${b.reason}::text, ${version}::int) AS j`);
    return r[0]!.j;
  }
}
