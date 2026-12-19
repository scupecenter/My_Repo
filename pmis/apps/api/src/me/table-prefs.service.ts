import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { mapDbError } from "../common/db-errors";
import { parse } from "../common/zod";
import { DbService } from "../db/db.service";
import { tablePrefsImportSchema, tablePrefsSaveSchema, tableScreenSchema } from "./table-prefs.schema";

/**
 * UX-13 phase 2 (contract 0.15.1401, migration 1401): the caller's own table preferences per screen (column order, hidden columns, widths, density,
 * display options). Personal display preference: any signed-in user, own rows only (row level security). No grant, role or permission change; the
 * web still reconciles the stored columns with the columns the caller may see.
 */
@Injectable()
export class TablePrefsService {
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

  async list() {
    return { prefs: await this.run<Record<string, Record<string, unknown>>>(Prisma.sql`SELECT my_table_prefs() AS r`) };
  }

  async save(screen: string, raw: unknown) {
    const s = parse(tableScreenSchema, screen);
    const b = parse(tablePrefsSaveSchema, raw);
    return this.run<{ screen: string; prefs: Record<string, unknown> | null }>(
      Prisma.sql`SELECT my_table_pref_save(${s}::text, ${JSON.stringify(b.prefs)}::jsonb) AS r`,
    );
  }

  async importPrefs(raw: unknown) {
    const b = parse(tablePrefsImportSchema, raw);
    return this.run<{ imported: number; skipped: number; prefs: Record<string, Record<string, unknown>> }>(
      Prisma.sql`SELECT my_table_prefs_import(${JSON.stringify(b.prefs)}::jsonb) AS r`,
    );
  }
}
