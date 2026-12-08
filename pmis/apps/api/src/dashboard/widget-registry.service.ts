import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { parseIfMatch } from '../common/etag';
import { ProblemException } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

const putSchema = z.object({ reason: z.string().trim().min(3).max(1000), enabled: z.boolean() }).strict();

interface RegistryJson {
  enabled: boolean;
  version: number;
  updated_at: string | null;
  updated_by: string | null;
  entries: unknown[];
}

/**
 * ENG-26 (migration 3090): the shared widget and KPI registry. Reading needs dashboard.view (the same right the dashboard catalogue already needs); the switch
 * is System Admin only, needs a reason and If-Match, and is audited. The registry adds no right and widens no access.
 */
@Injectable()
export class WidgetRegistryService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private async dto(j: RegistryJson | null, withEntries: boolean) {
    let updated_by: { id: string; display_name: string; employee_id: string | null } | null = null;
    if (j?.updated_by) {
      const u = await this.db.tx.$queryRaw<{ display_name: string; employee_id: string | null }[]>(Prisma.sql`SELECT display_name, employee_id FROM users WHERE id = ${j.updated_by}::uuid`);
      updated_by = { id: j.updated_by, display_name: u[0]?.display_name ?? '', employee_id: u[0]?.employee_id?.trim() ?? null };
    }
    return { enabled: j?.enabled ?? false, version: j?.version ?? 0, updated_at: j?.updated_at ?? null, updated_by, ...(withEntries ? { entries: j?.entries ?? [] } : {}) };
  }

  /** GET /widget-registry */
  async get(auth: AuthContext) {
    await this.access.requireModuleView(auth, 'dashboard');
    const r = await this.db.tx.$queryRaw<{ j: RegistryJson | null }[]>(Prisma.sql`SELECT widget_registry_json() AS j`);
    return this.dto(r[0]?.j ?? null, true);
  }

  /** PUT /settings/widget-registry */
  async put(ifMatch: string | undefined, raw: unknown) {
    if (!(await this.access.isSystemAdmin())) throw new ProblemException(403, 'action_forbidden', { detail: 'Only a System Admin switches the widget registry.' });
    const version = parseIfMatch(ifMatch);
    const b = parse(putSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: RegistryJson }[]>(Prisma.sql`
      SELECT admin_save_widget_registry(${b.enabled}::boolean, ${b.reason}::text, ${version}::int) AS j`);
    return this.dto(r[0]!.j, false);
  }
}
