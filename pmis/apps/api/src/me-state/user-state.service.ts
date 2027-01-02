import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import type { AuthContext } from "../auth/auth.types";
import { mapDbError } from "../common/db-errors";
import { parse } from "../common/zod";
import { DbService } from "../db/db.service";
import { stateKeySchema, statePutSchema, stateResetSchema } from "./user-state.schema";

export interface UserStateEntry { value: unknown; version: number }

/**
 * One personal state store (contract 0.15.4811, migration 4811, U-13). Every call acts on the signed-in caller only: the doors read the actor from the
 * session, never from the request, and the table has owner-only row level security with no write grant. No permission key, role or audit row: it is
 * the person's own display state. The caller needs to be signed in, nothing more.
 */
@Injectable()
export class UserStateService {
  constructor(private readonly db: DbService) {}

  private async run<T>(sql: Prisma.Sql): Promise<T> {
    try {
      const rows = await this.db.tx.$queryRaw<{ r: T }[]>(sql);
      return rows[0]?.r as T;
    } catch (e) {
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
  }

  /** GET /me/state: every key of the caller. */
  async list(_auth: AuthContext) {
    void _auth; // kept for a uniform service signature
    return { items: await this.run<Record<string, UserStateEntry>>(Prisma.sql`SELECT user_state_list() AS r`) };
  }

  /** GET /me/state/{key} */
  async get(_auth: AuthContext, key: string) {
    const k = parse(stateKeySchema, key);
    return this.run(Prisma.sql`SELECT user_state_get(${k}::text) AS r`);
  }

  /** PUT /me/state/{key} (version 0 for a new key) */
  async put(_auth: AuthContext, key: string, raw: unknown) {
    const k = parse(stateKeySchema, key);
    const b = parse(statePutSchema, raw);
    return this.run(Prisma.sql`SELECT user_state_put(${k}::text, ${JSON.stringify(b.value)}::jsonb, ${b.version}::int) AS r`);
  }

  /** DELETE /me/state/{key} */
  async remove(_auth: AuthContext, key: string) {
    const k = parse(stateKeySchema, key);
    return this.run(Prisma.sql`SELECT user_state_delete(${k}::text) AS r`);
  }

  /** POST /me/state/reset: reset my view (every key of the caller under a prefix, or all). */
  async reset(_auth: AuthContext, raw: unknown) {
    const b = parse(stateResetSchema, raw ?? {});
    return this.run(Prisma.sql`SELECT user_state_reset(${b.prefix}::text) AS r`);
  }
}
