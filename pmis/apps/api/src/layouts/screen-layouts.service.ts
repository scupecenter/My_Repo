import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import type { AuthContext } from "../auth/auth.types";
import { mapDbError } from "../common/db-errors";
import { parse } from "../common/zod";
import { DbService } from "../db/db.service";
import { layoutBodySchema, screenKeySchema } from "./screen-layouts.schema";

export interface StoredLayout {
  layout: Record<string, unknown>;
  updated_at: string;
}

/**
 * A person's table layout per screen (FR-12 slice 3, migration 1166). Personal display preference: the caller reads and writes only their own rows
 * (row level security and the actor inside the functions), so no grant, role or permission changes. The browser still removes any column the person
 * may not see when it applies a layout.
 */
@Injectable()
export class ScreenLayoutsService {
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

  /** GET /me/screen-layouts: every layout the caller kept. */
  async all(_auth: AuthContext) {
    return { screens: await this.run<Record<string, StoredLayout>>(Prisma.sql`SELECT layout_my_all() AS r`) };
  }

  /** PUT /me/screen-layouts/{screen} (last write wins) */
  async save(_auth: AuthContext, screen: string, raw: unknown) {
    const s = parse(screenKeySchema, screen);
    const b = parse(layoutBodySchema, raw);
    return this.run<{ screen_key: string; layout: Record<string, unknown>; updated_at: string }>(
      Prisma.sql`SELECT layout_my_save(${s}::text, ${JSON.stringify(b.layout)}::jsonb) AS r`,
    );
  }

  /** DELETE /me/screen-layouts/{screen}: back to the defaults. */
  async reset(_auth: AuthContext, screen: string) {
    const s = parse(screenKeySchema, screen);
    return this.run<{ screen_key: string; reset: boolean }>(Prisma.sql`SELECT layout_my_reset(${s}::text) AS r`);
  }
}
