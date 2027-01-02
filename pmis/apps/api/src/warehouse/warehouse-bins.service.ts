import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { AccessService } from "../access/access.service";
import { mapDbError } from "../common/db-errors";
import { parseIfMatch } from "../common/etag";
import { ProblemException } from "../common/problem";
import { parse, uuidSchema } from "../common/zod";
import { DbService } from "../db/db.service";

const putBin = z.object({ reason: z.string().trim().min(3).max(1000), bin_location: z.string().trim().max(60) }).strict();
const putSetting = z.object({ reason: z.string().trim().min(3).max(1000), enabled: z.boolean() }).strict();
const putMax = z.object({ reason: z.string().trim().min(3).max(1000), max_level: z.number().min(0).max(999_999_999).nullable() }).strict();

/**
 * Migration 1491 (item 10): the bin or shelf of an item in one store (site), the setting that switches it on (off by default) and the optional top level of an item.
 * The database decides every write (warehouse_item_bin_save, admin_save_wh_bins_setting, admin_save_reorder_max): rights, reason, audit, entity locks, region rules.
 */
@Injectable()
export class WarehouseBinsService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private async run<T>(sql: Prisma.Sql): Promise<T> {
    await this.db.tx.$executeRaw`SAVEPOINT wh_bins`;
    try {
      const rows = await this.db.tx.$queryRaw<{ r: T }[]>(sql);
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT wh_bins`;
      return rows[0]!.r;
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const p = mapDbError(e);
      if (!p) throw e;
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT wh_bins`;
      throw p;
    }
  }

  async list(itemRaw: unknown, siteRaw: unknown): Promise<{ enabled: boolean; items: unknown[] }> {
    await this.access.requireRegions("warehouse", "view");
    const item = itemRaw === undefined || itemRaw === "" ? null : parse(uuidSchema, itemRaw);
    const site = siteRaw === undefined || siteRaw === "" ? null : parse(uuidSchema, siteRaw);
    return this.run(Prisma.sql`SELECT warehouse_item_bins_list(${item}::uuid, ${site}::uuid) AS r`);
  }

  async save(itemRaw: string, siteRaw: string, raw: unknown) {
    const item = parse(uuidSchema, itemRaw);
    const site = parse(uuidSchema, siteRaw);
    const b = parse(putBin, raw);
    return this.run(Prisma.sql`SELECT warehouse_item_bin_save(${item}::uuid, ${site}::uuid, ${b.bin_location}::text, ${b.reason}::text) AS r`);
  }

  /** Migration 1602: the bin of an item in one wh_stores store. The database decides (warehouse_item_store_bin_save). */
  async saveStoreBin(itemRaw: string, storeRaw: string, raw: unknown) {
    const item = parse(uuidSchema, itemRaw);
    const store = parse(uuidSchema, storeRaw);
    const b = parse(putBin, raw);
    return this.run(Prisma.sql`SELECT warehouse_item_store_bin_save(${item}::uuid, ${store}::uuid, ${b.bin_location}::text, ${b.reason}::text) AS r`);
  }

  async setting() {
    if (!(await this.access.isSystemAdmin())) throw new ProblemException(403, "action_forbidden", { detail: "Only a System Admin sets the bin setting." });
    return this.run<{ enabled: boolean; version: number; updated_at: string | null; updated_by: string | null }>(Prisma.sql`SELECT wh_bins_settings_json() AS r`);
  }

  async saveSetting(ifMatch: string | undefined, raw: unknown) {
    if (!(await this.access.isSystemAdmin())) throw new ProblemException(403, "action_forbidden", { detail: "Only a System Admin sets the bin setting." });
    const version = parseIfMatch(ifMatch);
    const b = parse(putSetting, raw);
    return this.run<{ enabled: boolean; version: number; updated_at: string | null; updated_by: string | null }>(
      Prisma.sql`SELECT admin_save_wh_bins_setting(${b.enabled}::boolean, ${b.reason}::text, ${version}::int) AS r`);
  }

  async saveMax(itemRaw: string, ifMatch: string | undefined, raw: unknown) {
    const item = parse(uuidSchema, itemRaw);
    const version = ifMatch === undefined || ifMatch.trim() === "" ? null : parseIfMatch(ifMatch);
    const b = parse(putMax, raw);
    return this.run(Prisma.sql`SELECT admin_save_reorder_max(${item}::uuid, ${b.max_level}::numeric, ${b.reason}::text, ${version}::int) AS r`);
  }
}
