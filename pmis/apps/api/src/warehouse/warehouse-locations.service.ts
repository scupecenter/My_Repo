import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { AccessService } from "../access/access.service";
import { mapDbError } from "../common/db-errors";
import { parseIfMatch } from "../common/etag";
import { ProblemException } from "../common/problem";
import { parse, uuidSchema } from "../common/zod";
import { DbService } from "../db/db.service";

const reason = z.string().trim().min(3).max(1000);
const createBody = z.object({
  reason, site_id: uuidSchema, parent_id: uuidSchema.nullable().optional(), kind: z.enum(["aisle", "rack", "bin"]),
  code: z.string().trim().min(1).max(30), label: z.string().trim().max(120).nullable().optional(),
}).strict();
const patchBody = z.object({ reason, code: z.string().trim().min(1).max(30), label: z.string().trim().max(120).nullable().optional(), active: z.boolean().optional() }).strict();
const deleteBody = z.object({ reason }).strict();
const placeBody = z.object({ reason, location_id: uuidSchema.nullable() }).strict();
const putSetting = z.object({ reason, enabled: z.boolean() }).strict();
const pickBody = z.object({ site_id: uuidSchema, item_ids: z.array(uuidSchema).max(500) }).strict();

type Setting = { enabled: boolean; version: number; updated_at: string | null; updated_by: string | null };

/**
 * Migration 3490 (WH-LOC): aisle, rack and bin locations below a store, the placement of an item in a location (the item bin of 1491 follows it) and the picking
 * order. Off by default (setting warehouse.locations.enabled). The database decides every write: right (Warehouse items admin), reason, audit, region rules.
 */
@Injectable()
export class WarehouseLocationsService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private async run<T>(sql: Prisma.Sql): Promise<T> {
    await this.db.tx.$executeRaw`SAVEPOINT wh_locations`;
    try {
      const rows = await this.db.tx.$queryRaw<{ r: T }[]>(sql);
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT wh_locations`;
      return rows[0]!.r;
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const p = mapDbError(e);
      if (!p) throw e;
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT wh_locations`;
      throw p;
    }
  }

  async list(siteRaw: unknown) {
    await this.access.requireRegions("warehouse", "view");
    const site = siteRaw === undefined || siteRaw === "" ? null : parse(uuidSchema, siteRaw);
    return this.run<{ enabled: boolean; items: unknown[] }>(Prisma.sql`SELECT warehouse_locations_list(${site}::uuid) AS r`);
  }

  async create(raw: unknown) {
    const b = parse(createBody, raw);
    return this.run(Prisma.sql`SELECT warehouse_location_save(NULL::uuid, ${b.site_id}::uuid, ${b.parent_id ?? null}::uuid, ${b.kind}::text, ${b.code}::text, ${b.label ?? null}::text, true, ${b.reason}::text, NULL::int) AS r`);
  }

  async patch(idRaw: string, ifMatch: string | undefined, raw: unknown) {
    const id = parse(uuidSchema, idRaw);
    const b = parse(patchBody, raw);
    const v = ifMatch === undefined || ifMatch.trim() === "" ? null : parseIfMatch(ifMatch);
    return this.run(Prisma.sql`SELECT warehouse_location_save(${id}::uuid, NULL::uuid, NULL::uuid, NULL::text, ${b.code}::text, ${b.label ?? null}::text, ${b.active ?? null}::boolean, ${b.reason}::text, ${v}::int) AS r`);
  }

  async remove(idRaw: string, raw: unknown) {
    const id = parse(uuidSchema, idRaw);
    const b = parse(deleteBody, raw);
    return this.run(Prisma.sql`SELECT warehouse_location_delete(${id}::uuid, ${b.reason}::text) AS r`);
  }

  async place(itemRaw: string, siteRaw: string, raw: unknown) {
    const item = parse(uuidSchema, itemRaw);
    const site = parse(uuidSchema, siteRaw);
    const b = parse(placeBody, raw);
    return this.run(Prisma.sql`SELECT warehouse_item_bin_location_set(${item}::uuid, ${site}::uuid, ${b.location_id}::uuid, ${b.reason}::text) AS r`);
  }

  async pickOrder(raw: unknown) {
    await this.access.requireRegions("warehouse", "view");
    const b = parse(pickBody, raw);
    return this.run(Prisma.sql`SELECT warehouse_pick_order(${b.site_id}::uuid, ${b.item_ids}::uuid[]) AS r`);
  }

  async setting() {
    if (!(await this.access.isSystemAdmin())) throw new ProblemException(403, "action_forbidden", { detail: "Only a System Admin sets the locations setting." });
    return this.run<Setting>(Prisma.sql`SELECT wh_locations_settings_json() AS r`);
  }

  async saveSetting(ifMatch: string | undefined, raw: unknown) {
    if (!(await this.access.isSystemAdmin())) throw new ProblemException(403, "action_forbidden", { detail: "Only a System Admin sets the locations setting." });
    const version = parseIfMatch(ifMatch);
    const b = parse(putSetting, raw);
    return this.run<Setting>(Prisma.sql`SELECT admin_save_wh_locations_setting(${b.enabled}::boolean, ${b.reason}::text, ${version}::int) AS r`);
  }
}
