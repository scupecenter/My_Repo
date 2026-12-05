import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

const putSchema = z.object({
  reason: z.string().trim().min(3).max(1000),
  smtp: z.boolean(),
  web_push: z.boolean(),
  jobs: z.boolean(),
}).strict();

interface SwitchesJson {
  smtp: boolean;
  web_push: boolean;
  jobs: boolean;
  updated_at: string | null;
  updated_by: string | null;
  version: number;
  can_edit: boolean;
}

/**
 * Settings, Integrations > Switches (migration 8030): `integrations.switches`. A switch set to off holds SMTP sending, Web Push sending or the background jobs even when the server
 * is configured for them; on changes nothing by itself (the server configuration still decides). Read by every signed-in user; changed by a System Admin or an all-regions delegate
 * of `settings` edit, with a reason and If-Match, audited by the database (admin_set_integration_switches).
 */
@Injectable()
export class IntegrationSwitchesService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private async dto(j: SwitchesJson) {
    let updated_by: { id: string; display_name: string; employee_id: string | null } | null = null;
    if (j.updated_by) {
      const u = await this.db.tx.$queryRaw<{ display_name: string; employee_id: string | null }[]>(Prisma.sql`SELECT display_name, employee_id FROM users WHERE id = ${j.updated_by}::uuid`);
      updated_by = { id: j.updated_by, display_name: u[0]?.display_name ?? '', employee_id: u[0]?.employee_id?.trim() ?? null };
    }
    return { smtp: j.smtp, web_push: j.web_push, jobs: j.jobs, updated_at: j.updated_at, updated_by, version: j.version, can_edit: j.can_edit };
  }

  /** GET /settings/integration-switches */
  async get() {
    const r = await this.db.tx.$queryRaw<{ j: SwitchesJson }[]>(Prisma.sql`SELECT integration_switches_json() AS j`);
    return this.dto(r[0]!.j);
  }

  /** PUT /settings/integration-switches */
  async put(ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const b = parse(putSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: SwitchesJson }[]>(Prisma.sql`
      SELECT admin_set_integration_switches(${b.smtp}::boolean, ${b.web_push}::boolean, ${b.jobs}::boolean, ${b.reason}::text, ${version}::int) AS j`);
    return this.dto(r[0]!.j);
  }
}
