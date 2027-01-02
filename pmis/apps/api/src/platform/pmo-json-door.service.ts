import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { dateStringSchema, parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';

// Re-exported so subclasses declare their Nest constructor (design:paramtypes
// for db/access) without duplicating this import header.
export { AccessService, DbService };

/**
 * Shared door base for the PMO JSON services (foundation and features):
 * one owner for the injected db/access pair, the `AS j` row unwrap, the
 * caller id parse and the optional reference-date parse, exactly as each
 * service did inline. Each service keeps only its own doors and rules.
 */
export abstract class PmoJsonDoorService {
  protected constructor(
    protected readonly db: DbService,
    protected readonly access: AccessService,
  ) {}

  protected async one<T>(sql: Promise<{ j: T }[]>): Promise<T> {
    const r = await sql;
    return r[0]!.j;
  }

  protected userId(auth: AuthContext): string {
    return parse(uuidSchema, auth.user.id);
  }

  protected refDate(raw: unknown): string | null {
    if (raw === undefined || raw === null || raw === '') return null;
    return parse(dateStringSchema, raw);
  }
}
