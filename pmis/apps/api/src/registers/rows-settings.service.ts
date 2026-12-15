import { Prisma } from '../generated/prisma/client';
import { z, type ZodTypeAny } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { runDbDoor } from '../platform/db-door';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

/**
 * One owner for the register rows-settings services (jscpd wave 2): rows
 * edited in Settings, read needs Settings view, write needs
 * admin.settings edit with a reason and If-Match, and the database door
 * runs inside a savepoint so a mapped database error rolls back cleanly.
 */
export type RowsJson = Record<string, unknown>;

export abstract class RowsSettingsService<S extends ZodTypeAny> {
  protected constructor(
    protected readonly db: DbService,
    private readonly access: AccessService,
    private readonly cfg: {
      savepoint: string;
      schema: S;
      listSql: Prisma.Sql;
      saveSql: (body: z.infer<S>, version: number | null) => Prisma.Sql;
    },
  ) {}

  private door(sql: Prisma.Sql): Promise<RowsJson> {
    return runDbDoor(this.db, this.cfg.savepoint, sql, {});
  }

  async list(auth: AuthContext): Promise<RowsJson> {
    await this.access.requireModuleView(auth, 'admin.settings');
    return this.door(this.cfg.listSql);
  }

  async save(ifMatch: string | undefined, raw: unknown): Promise<RowsJson> {
    await this.access.requireAdmin('admin.settings', 'edit');
    const b = parse(this.cfg.schema, raw);
    const v = ifMatch === undefined || ifMatch.trim() === '' ? null : parseIfMatch(ifMatch);
    return this.door(this.cfg.saveSql(b, v));
  }
}

/** The rows body every register rows-settings door takes. */
export const registerCode = z.string().regex(/^[a-z][a-z0-9_]{0,40}$/);
export const registerKey = z.string().regex(/^[a-z][a-z_]{1,30}$/);
export function rowsBody<R extends ZodTypeAny>(row: R) {
  return z.object({
    reason: z.string().trim().min(3).max(1000),
    rows: z.array(row).max(60),
  }).strict();
}
export const rowOrder = {
  sort_order: z.number().int().min(0).max(100000).optional(),
  is_active: z.boolean().optional(),
};
