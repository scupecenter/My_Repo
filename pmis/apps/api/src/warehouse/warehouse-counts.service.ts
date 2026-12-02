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
const qtyText = z.union([z.number(), z.string()]).transform((v) => String(v));
const openBody = z.object({
  reason, site_id: uuidSchema.nullable().optional(), location_id: uuidSchema.nullable().optional(), item_ids: z.array(uuidSchema).max(2000).optional(),
  all_with_stock: z.boolean().optional(), note: z.string().trim().max(1000).nullable().optional(),
}).strict();
const enterBody = z.object({
  reason,
  lines: z.array(z.object({
    item_id: uuidSchema, counted_qty: qtyText.nullable(), reason_code: z.enum(["damaged", "lost", "found", "miscount", "other"]).nullable().optional(), note: z.string().trim().max(500).nullable().optional(),
  }).strict()).min(1).max(2000),
}).strict();
const addBody = z.object({ reason, item_id: uuidSchema }).strict();
const reasonBody = z.object({ reason }).strict();
const putSetting = z.object({ reason, enabled: z.boolean().optional(), freeze: z.boolean().optional(), require_reason: z.boolean().optional() }).strict();

type Setting = { enabled: boolean; freeze: boolean; require_reason: boolean; version: number; updated_at: string | null; updated_by: string | null };

/**
 * Migration 3520 (WH-CNT): cycle counting of the central stock. A count sheet takes a snapshot, optionally freezes the items, and closing it creates one DRAFT
 * adjustment through the existing adjustment document and approval. Off by default (setting warehouse.counts.enabled). The count entry uses the existing
 * warehouse edit right, checked by the database (reg_require_grant warehouse, edit); no new permission key.
 */
@Injectable()
export class WarehouseCountsService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private async run<T>(sql: Prisma.Sql): Promise<T> {
    await this.db.tx.$executeRaw`SAVEPOINT wh_counts`;
    try {
      const rows = await this.db.tx.$queryRaw<{ r: T }[]>(sql);
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT wh_counts`;
      return rows[0]!.r;
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const p = mapDbError(e);
      if (!p) throw e;
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT wh_counts`;
      throw p;
    }
  }

  async list(status: unknown) {
    await this.access.requireRegions("warehouse", "view");
    const s = parse(z.enum(["open", "closed", "cancelled"]).optional(), status === "" ? undefined : status);
    return this.run<{ settings: Setting; items: unknown[] }>(Prisma.sql`SELECT warehouse_counts_list(${s ?? null}::text) AS r`);
  }

  async get(idRaw: string) {
    await this.access.requireRegions("warehouse", "view");
    const id = parse(uuidSchema, idRaw);
    const r = await this.run<unknown>(Prisma.sql`SELECT warehouse_count_get(${id}::uuid) AS r`);
    if (!r) throw new ProblemException(404, "not_found", { detail: "The count does not exist or is not visible to you." });
    return r;
  }

  async open(raw: unknown) {
    const b = parse(openBody, raw);
    return this.run(Prisma.sql`SELECT warehouse_count_open(${b.site_id ?? null}::uuid, ${b.location_id ?? null}::uuid, ${b.item_ids ?? null}::uuid[], ${b.all_with_stock ?? false}::boolean, ${b.note ?? null}::text, ${b.reason}::text) AS r`);
  }

  async addItem(idRaw: string, raw: unknown) {
    const id = parse(uuidSchema, idRaw);
    const b = parse(addBody, raw);
    return this.run(Prisma.sql`SELECT warehouse_count_add_item(${id}::uuid, ${b.item_id}::uuid, ${b.reason}::text) AS r`);
  }

  async enter(idRaw: string, ifMatch: string | undefined, raw: unknown) {
    const id = parse(uuidSchema, idRaw);
    const b = parse(enterBody, raw);
    const v = ifMatch === undefined || ifMatch.trim() === "" ? null : parseIfMatch(ifMatch);
    return this.run(Prisma.sql`SELECT warehouse_count_enter(${id}::uuid, ${JSON.stringify(b.lines)}::jsonb, ${b.reason}::text, ${v}::int) AS r`);
  }

  async close(idRaw: string, ifMatch: string | undefined, raw: unknown) {
    const id = parse(uuidSchema, idRaw);
    const b = parse(reasonBody, raw);
    const v = ifMatch === undefined || ifMatch.trim() === "" ? null : parseIfMatch(ifMatch);
    return this.run(Prisma.sql`SELECT warehouse_count_close(${id}::uuid, ${b.reason}::text, ${v}::int) AS r`);
  }

  async cancel(idRaw: string, ifMatch: string | undefined, raw: unknown) {
    const id = parse(uuidSchema, idRaw);
    const b = parse(reasonBody, raw);
    const v = ifMatch === undefined || ifMatch.trim() === "" ? null : parseIfMatch(ifMatch);
    return this.run(Prisma.sql`SELECT warehouse_count_cancel(${id}::uuid, ${b.reason}::text, ${v}::int) AS r`);
  }

  async setting() {
    if (!(await this.access.isSystemAdmin())) throw new ProblemException(403, "action_forbidden", { detail: "Only a System Admin sets the counting setting." });
    return this.run<Setting>(Prisma.sql`SELECT wh_counts_cfg() AS r`);
  }

  async saveSetting(ifMatch: string | undefined, raw: unknown) {
    if (!(await this.access.isSystemAdmin())) throw new ProblemException(403, "action_forbidden", { detail: "Only a System Admin sets the counting setting." });
    const version = parseIfMatch(ifMatch);
    const b = parse(putSetting, raw);
    return this.run<Setting>(Prisma.sql`SELECT admin_save_wh_counts_setting(${b.enabled ?? null}::boolean, ${b.freeze ?? null}::boolean, ${b.require_reason ?? null}::boolean, ${b.reason}::text, ${version}::int) AS r`);
  }
}
