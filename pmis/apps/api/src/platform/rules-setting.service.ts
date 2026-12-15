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
/** The save-body tail of the registry screens: reason, and the GET answer's version/can_edit may stay in the body. */
export const registrySaveTail = {
  reason: z.string().trim().min(3).max(1000),
  version: z.number().int().min(0).optional(),
  can_edit: z.boolean().optional(),
};

/** The audited reason every settings write carries. */
export const settingReason = z.string().trim().min(3).max(1000);

/** Resolve the updated-by user the same way in every settings DTO. */
export async function resolveUpdatedBy(db: DbService, id: string | null): Promise<UpdatedBy | null> {
  if (!id) return null;
  const u = await db.tx.$queryRaw<{ display_name: string; employee_id: string | null }[]>`SELECT display_name, employee_id FROM users WHERE id = ${id}::uuid`;
  return { id, display_name: u[0]?.display_name ?? '', employee_id: u[0]?.employee_id?.trim() ?? null };
}

/**
 * One owner for the settings services (jscpd wave 3): read the JSON
 * door, write through the owning door with a reason and If-Match,
 * and resolve updated_by the same way. Each service keeps its
 * schema, door names, DTO fields and its exact guards: the default
 * read is admin.settings view and the default write is
 * admin.settings edit; a service with a different gate (System
 * Admin only, open read, step-up) passes its guard, which runs in
 * the same position the inline code ran it (before validation).
 */
export abstract class RulesSettingService<J extends SettingJson, S extends ZodTypeAny, D extends { version: number } = { version: number }> {
  protected constructor(
    protected readonly db: DbService,
    protected readonly access: AccessService,
    private readonly cfg: {
      schema: S;
      getSql: Prisma.Sql;
      saveSql: (body: z.infer<S>, version: number | null) => Prisma.Sql;
      dto: (j: J, updatedBy: UpdatedBy | null) => D;
      readGuard?: (auth: AuthContext | undefined) => Promise<void>;
      writeGuard?: (auth: AuthContext | undefined) => Promise<void>;
    },
  ) {}

  private async dto(j: J) {
    return this.cfg.dto(j, await resolveUpdatedBy(this.db, j.updated_by));
  }

  /** Read; services whose read is open call it with no auth. */
  get(auth?: AuthContext) {
    return this.readSetting(auth);
  }

  /**
   * Write, in either call shape the controllers use:
   * put(auth, ifMatch, raw) or put(ifMatch, raw).
   */
  put(authOrIfMatch: AuthContext | string | undefined, ifMatchOrRaw: string | unknown, raw?: unknown) {
    if (raw !== undefined) return this.writeSetting(authOrIfMatch as AuthContext, ifMatchOrRaw as string | undefined, raw);
    return this.writeSetting(undefined, authOrIfMatch as string | undefined, ifMatchOrRaw);
  }

  protected async readSetting(auth?: AuthContext) {
    if (this.cfg.readGuard) await this.cfg.readGuard(auth);
    else await this.access.requireModuleView(auth as AuthContext, 'admin.settings');
    const r = await this.db.tx.$queryRaw<{ j: J }[]>(this.cfg.getSql);
    return this.dto(r[0]!.j);
  }

  protected async writeSetting(auth: AuthContext | undefined, ifMatch: string | undefined, raw: unknown) {
    if (this.cfg.writeGuard) await this.cfg.writeGuard(auth);
    else await this.access.requireAdmin('admin.settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const b = parse(this.cfg.schema, raw);
    const r = await this.db.tx.$queryRaw<{ j: J }[]>(this.cfg.saveSql(b, version));
    return this.dto(r[0]!.j);
  }
}
