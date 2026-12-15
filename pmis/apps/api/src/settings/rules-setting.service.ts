import { Prisma } from '../generated/prisma/client';
import { z, type ZodTypeAny } from 'zod';
import type { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import type { DbService } from '../db/db.service';

export interface UpdatedBy {
  id: string;
  display_name: string;
  employee_id: string | null;
}
export interface SettingJson {
  version: number;
  updated_at: string | null;
  updated_by: string | null;
}

/** The short code every rules-setting schema shares. */
export const settingCode = z.string().trim().min(1).max(60);
/** The audited reason every settings write carries. */
export const settingReason = z.string().trim().min(3).max(1000);

/**
 * One owner for the admin.settings rules services (jscpd wave 3):
 * reads need the Settings screen (admin.settings view), writes need
 * admin.settings edit with a reason and If-Match through the owning
 * database door, and the DTO resolves updated_by the same way. Each
 * service keeps its schema, its door names and its DTO fields.
 */
export abstract class RulesSettingService<J extends SettingJson, S extends ZodTypeAny> {
  protected constructor(
    protected readonly db: DbService,
    private readonly access: AccessService,
    private readonly cfg: {
      schema: S;
      getSql: Prisma.Sql;
      saveSql: (body: z.infer<S>, version: number) => Prisma.Sql;
      dto: (j: J, updatedBy: UpdatedBy | null) => unknown;
    },
  ) {}

  private async dto(j: J) {
    let updatedBy: UpdatedBy | null = null;
    if (j.updated_by) {
      const u = await this.db.tx.$queryRaw<{ display_name: string; employee_id: string | null }[]>`SELECT display_name, employee_id FROM users WHERE id = ${j.updated_by}::uuid`;
      updatedBy = { id: j.updated_by, display_name: u[0]?.display_name ?? '', employee_id: u[0]?.employee_id?.trim() ?? null };
    }
    return this.cfg.dto(j, updatedBy);
  }

  async get(auth: AuthContext) {
    await this.access.requireModuleView(auth, 'admin.settings');
    const r = await this.db.tx.$queryRaw<{ j: J }[]>(this.cfg.getSql);
    return this.dto(r[0]!.j);
  }

  async put(_auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const b = parse(this.cfg.schema, raw);
    const r = await this.db.tx.$queryRaw<{ j: J }[]>(this.cfg.saveSql(b, version));
    return this.dto(r[0]!.j);
  }
}
