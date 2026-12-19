import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { z } from "zod";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { decodeCursor, encodeCursor, parseLimit } from "../common/cursor";
import { mapDbError } from "../common/db-errors";
import { parseIfMatch } from "../common/etag";
import { ProblemException, problems } from "../common/problem";
import { oneParam, Query } from "../common/query";
import { parse, uuidSchema } from "../common/zod";
import { DbService } from "../db/db.service";

const reason = z.string().trim().min(3).max(1000);
const RECORD_TYPES = [
  "te_dn",
  "cw_dn",
  "te_rn",
  "cw_rn",
  "pl",
  "open",
  "adj",
] as const;
const FORM_KINDS = ["dn", "rn", "pac", "fac", "snag_list"] as const;
const seqFields = {
  region_code: z
    .string()
    .regex(/^[A-Z]{1,6}$/)
    .nullable(),
  pattern: z.string().min(6).max(80),
  reset: z.enum(["never", "yearly"]),
  next_value: z.number().int().min(1).max(999_999_999),
  is_active: z.boolean(),
};
const seqCreate = z
  .object({
    ...seqFields,
    key: z.string().regex(/^[A-Z0-9][A-Z0-9-]{1,40}$/),
    form_kind: z.enum(FORM_KINDS).nullable().optional(),
    record_type: z.enum(RECORD_TYPES).nullable().optional(),
    region_id: z.number().int().min(1).nullable().optional(),
    reason,
  })
  .partial({ region_code: true, reset: true, next_value: true, is_active: true })
  .strict();
const seqPatch = z
  .object({ ...seqFields, reason })
  .partial({
    region_code: true,
    pattern: true,
    reset: true,
    next_value: true,
    is_active: true,
  })
  .strict()
  .refine((b) => Object.keys(b).length >= 2, {
    message: "Change at least one field.",
    path: [],
  });
const vendorPut = z
  .object({ wl_vendor: z.string().trim().min(1).max(60).nullable(), reason })
  .strict();
const limitPut = z
  .object({
    reorder_level: z.number().min(0).max(999_999_999).nullable(),
    reorder_qty: z.number().gt(0).max(999_999_999).nullable().optional(),
    reason,
  })
  .strict();
const storeBody = z
  .object({
    code: z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,29}$/),
    name_en: z.string().trim().min(1).max(120),
    name_ar: z.string().trim().min(1).max(120).nullable().optional(),
    region_id: z.number().int().positive(),
    is_active: z.boolean().optional(),
    reason,
  })
  .strict();
const itemSupplierPut = z.object({ state: z.enum(["listed", "preferred", "removed"]), reason }).strict();
const storeBody = z
  .object({
    code: z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,29}$/),
    name_en: z.string().trim().min(1).max(120),
    name_ar: z.string().trim().min(1).max(120).nullable().optional(),
    region_id: z.number().int().positive(),
    is_active: z.boolean().optional(),
    reason,
  })
  .strict();
const RMA_STATUSES = ["sent", "replaced", "credited", "rejected", "closed"];
const rmaCreate = z
  .object({
    item_id: uuidSchema,
    qty: z.number().gt(0).max(999_999_999),
    // 1517: the supplier text may be left empty when a supplier party is chosen (it is then filled from the party name)
    supplier: z.string().trim().max(200).optional(),
    supplier_party_id: uuidSchema.nullable().optional(),
    reason,
    movement_id: uuidSchema.nullable().optional(),
    sent_on: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
  })
  .strict()
  .refine((v) => (v.supplier ?? "") !== "" || !!v.supplier_party_id, { path: ["supplier"], message: "The supplier is required." });
const rmaStatus = z
  .object({
    status: z.enum(["replaced", "credited", "rejected", "closed"]),
    note: z.string().trim().max(1000).optional(),
  })
  .strict();
const NEED_STATUSES = [
  "complete",
  "short",
  "pending_configuration",
  "not_applicable",
];

/**
 * Migration 0053 (work package P7: Q105, Q106, Q107, D6): the numbering service (`/number-sequences`), the TE dispatch view of each site (the Q65 date and
 * the need-based Workspace status, side by side), the region WL vendors (Setting tblRegionVendor, D58) and the list of the owner data still missing.
 */
const pacPut = z
  .object({ qty_source: z.enum(["as_built", "net"]), reason })
  .strict();

@Injectable()
export class WarehouseConfigService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
  ) {}

  private async call<T>(sql: Prisma.Sql): Promise<T> {
    await this.db.tx.$executeRaw`SAVEPOINT whc_call`;
    try {
      const rows = await this.db.tx.$queryRaw<{ r: T }[]>(sql);
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT whc_call`;
      const r = rows[0]?.r;
      if (r === undefined || r === null)
        throw new ProblemException(500, "internal_error", {});
      return r;
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const p = mapDbError(e);
      if (!p) throw e;
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT whc_call`;
      throw p;
    }
  }

  // ------------------------------------------------------------------ numbering (Q106)
  private async requireSettingsView(auth: AuthContext): Promise<void> {
    if (await this.access.isAdmin("settings", "edit")) return;
    await this.access.requireAnyModuleView(auth, [
      "admin.settings",
      "settings",
      "warehouse",
    ]);
  }

  async listSequences(auth: AuthContext): Promise<{ items: unknown[] }> {
    await this.requireSettingsView(auth);
    const rows = await this.db.tx.$queryRaw<{ j: unknown }[]>(
      Prisma.sql`SELECT doc_sequence_json(key) AS j FROM doc_sequences ORDER BY key COLLATE "C"`,
    );
    return { items: rows.map((r) => r.j) };
  }

  async createSequence(
    raw: unknown,
  ): Promise<Record<string, unknown> & { version: number }> {
    await this.access.requireAdmin("settings", "edit");
    const b = parse(seqCreate, raw);
    const { key, reason: why, ...patch } = b;
    return this.call(
      Prisma.sql`SELECT admin_save_doc_sequence(${key}::text, true, ${JSON.stringify(patch)}::jsonb, ${why}::text, NULL::int) AS r`,
    );
  }

  async updateSequence(
    key: string,
    ifMatch: string | undefined,
    raw: unknown,
  ): Promise<Record<string, unknown> & { version: number }> {
    const version = parseIfMatch(ifMatch);
    await this.access.requireAdmin("settings", "edit");
    const b = parse(seqPatch, raw);
    const { reason: why, ...patch } = b;
    return this.call(
      Prisma.sql`SELECT admin_save_doc_sequence(${key}::text, false, ${JSON.stringify(patch)}::jsonb, ${why}::text, ${version}::int) AS r`,
    );
  }

  // ------------------------------------------------------------------ region WL vendor (D58)
  async listRegionVendors(auth: AuthContext): Promise<{ items: unknown[] }> {
    await this.access.requireModuleView(auth, "warehouse");
    const rows = await this.db.tx.$queryRaw<unknown[]>(Prisma.sql`
      SELECT r.id AS region_id, r.name_en AS region_name, v.wl_vendor, coalesce(v.version, 0) AS version
      FROM regions r LEFT JOIN warehouse_region_vendors v ON v.region_id = r.id ORDER BY r.id`);
    return { items: rows };
  }

  async putRegionVendor(
    rawRegion: string,
    ifMatch: string | undefined,
    raw: unknown,
  ): Promise<{ region_id: number; wl_vendor: string | null; version: number }> {
    const version =
      ifMatch === undefined || ifMatch.trim() === ""
        ? null
        : parseIfMatch(ifMatch);
    await this.access.requireAdmin("warehouse_items", "edit");
    if (!/^[1-9][0-9]{0,3}$/.test(rawRegion))
      throw problems.notFound("Unknown region.");
    const b = parse(vendorPut, raw);
    return this.call(
      Prisma.sql`SELECT admin_save_region_vendor(${Number(rawRegion)}::int, ${b.wl_vendor}::text, ${b.reason}::text, ${version}::int) AS r`,
    );
  }

  // ------------------------------------------------------------------ stores (contract 0.15.1540)
  /** The stores the caller may read (by region). Needs the warehouse view. */
  async listStores(auth: AuthContext, q: Query): Promise<{ items: unknown[] }> {
    await this.access.requireRegions("warehouse", "view");
    const all = oneParam(q, "include_inactive") === "true";
    const rows = await this.db.tx.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
      SELECT s.id::text AS id, s.code, s.name_en, s.name_ar, s.region_id, s.is_active, s.version
      FROM wh_stores s WHERE ${all ? Prisma.sql`true` : Prisma.sql`s.is_active`} ORDER BY s.code COLLATE "C"`);
    return { items: rows };
  }

  /** Create (no id) or change a store: System Admin or a delegate of warehouse.items.edit for all regions, a reason, audited. */
  async saveStore(rawId: string | null, ifMatch: string | undefined, raw: unknown): Promise<{ version: number } & Record<string, unknown>> {
    const version = ifMatch === undefined || ifMatch.trim() === "" ? null : parseIfMatch(ifMatch);
    await this.access.requireAdmin("warehouse_items", "edit");
    if (rawId !== null && !uuidSchema.safeParse(rawId).success) throw problems.notFound("Unknown store.");
    const b = parse(storeBody, raw);
    return this.call(
      Prisma.sql`SELECT admin_save_store(${rawId}::uuid, ${b.code}::text, ${b.name_en}::text, ${b.name_ar ?? null}::text, ${b.region_id}::int, ${b.is_active ?? null}::boolean, ${b.reason}::text, ${version}::int) AS r`,
    );
  }

  // ------------------------------------------------------------------ suppliers per item (contract 0.15.1541)
  /** The suppliers of an item, the preferred one first. Needs the warehouse view. */
  async listItemSuppliers(rawItem: string): Promise<{ items: unknown[] }> {
    await this.access.requireRegions("warehouse", "view");
    if (!uuidSchema.safeParse(rawItem).success) throw problems.notFound("Unknown item.");
    const rows = await this.db.tx.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
      SELECT s.supplier_party_id::text AS supplier_party_id, e.name AS supplier, s.is_preferred, e.is_active
      FROM warehouse_item_suppliers s JOIN external_parties e ON e.id = s.supplier_party_id
      WHERE s.item_id = ${rawItem}::uuid ORDER BY s.is_preferred DESC, e.name`);
    return { items: rows };
  }

  /** List, prefer or remove one supplier of an item: System Admin or a delegate of warehouse.items.edit for all regions, a reason, audited. */
  async putItemSupplier(rawItem: string, rawParty: string, raw: unknown): Promise<unknown> {
    await this.access.requireAdmin("warehouse_items", "edit");
    if (!uuidSchema.safeParse(rawItem).success) throw problems.notFound("Unknown item.");
    if (!uuidSchema.safeParse(rawParty).success) throw problems.notFound("Unknown supplier.");
    const b = parse(itemSupplierPut, raw);
    return this.call(Prisma.sql`SELECT admin_save_item_supplier(${rawItem}::uuid, ${rawParty}::uuid, ${b.state}::text, ${b.reason}::text) AS r`);
  }
  // ------------------------------------------------------------------ stores (contract 0.15.1540)
  /** The stores the caller may read (by region). Needs the warehouse view. */
  async listStores(auth: AuthContext, q: Query): Promise<{ items: unknown[] }> {
    await this.access.requireRegions("warehouse", "view");
    const all = oneParam(q, "include_inactive") === "true";
    const rows = await this.db.tx.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
      SELECT s.id::text AS id, s.code, s.name_en, s.name_ar, s.region_id, s.is_active, s.version
      FROM wh_stores s WHERE ${all ? Prisma.sql`true` : Prisma.sql`s.is_active`} ORDER BY s.code COLLATE "C"`);
    return { items: rows };
  }

  /** Create (no id) or change a store: System Admin or a delegate of warehouse.items.edit for all regions, a reason, audited. */
  async saveStore(rawId: string | null, ifMatch: string | undefined, raw: unknown): Promise<{ version: number } & Record<string, unknown>> {
    const version = ifMatch === undefined || ifMatch.trim() === "" ? null : parseIfMatch(ifMatch);
    await this.access.requireAdmin("warehouse_items", "edit");
    if (rawId !== null && !uuidSchema.safeParse(rawId).success) throw problems.notFound("Unknown store.");
    const b = parse(storeBody, raw);
    return this.call(
      Prisma.sql`SELECT admin_save_store(${rawId}::uuid, ${b.code}::text, ${b.name_en}::text, ${b.name_ar ?? null}::text, ${b.region_id}::int, ${b.is_active ?? null}::boolean, ${b.reason}::text, ${version}::int) AS r`,
    );
  }

  // ------------------------------------------------------------------ reorder limits (contract 0.15.342)
  /** Items with a reorder limit, with the available stock; `below_reorder` is true when the stock is at or under the level. Needs the warehouse view. */
  async listReorderLimits(
    auth: AuthContext,
    q: Query,
  ): Promise<{ items: unknown[] }> {
    await this.access.requireRegions("warehouse", "view");
    const below = oneParam(q, "below") === "true";
    const rows = await this.db.tx.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
      SELECT l.item_id::text AS item_id, i.item_code, i.name AS item_name, i.unit AS uom, l.reorder_level::float8 AS reorder_level, l.reorder_qty::float8 AS reorder_qty, l.max_level::float8 AS max_level,
        coalesce(s.available, 0)::float8 AS available, (coalesce(s.available, 0) <= l.reorder_level) AS below_reorder, l.version
      FROM warehouse_reorder_limits l JOIN warehouse_items i ON i.id = l.item_id LEFT JOIN wh_stock_levels(NULL::uuid, NULL::uuid) s ON s.item_id = l.item_id
      WHERE i.is_active ${below ? Prisma.sql`AND coalesce(s.available, 0) <= l.reorder_level` : Prisma.empty}
      ORDER BY i.item_code COLLATE "C"`);
    return { items: rows };
  }

  async putReorderLimit(
    rawItem: string,
    ifMatch: string | undefined,
    raw: unknown,
  ): Promise<unknown> {
    const version =
      ifMatch === undefined || ifMatch.trim() === ""
        ? null
        : parseIfMatch(ifMatch);
    await this.access.requireAdmin("warehouse_items", "edit");
    if (!uuidSchema.safeParse(rawItem).success)
      throw problems.notFound("Unknown item.");
    const b = parse(limitPut, raw);
    return this.call(
      Prisma.sql`SELECT admin_save_reorder_limit(${rawItem}::uuid, ${b.reorder_level}::numeric, ${b.reorder_qty ?? null}::numeric, ${b.reason}::text, ${version}::int) AS r`,
    );
  }

  // ------------------------------------------------------------------ supplier returns (RMA, contract 0.15.342)
  async listRma(auth: AuthContext, q: Query): Promise<{ items: unknown[] }> {
    await this.access.requireRegions("warehouse", "view");
    const status = oneParam(q, "status");
    if (status !== undefined && !RMA_STATUSES.includes(status))
      throw problems.validation([
        { path: "/status", code: "invalid", message: "sent, replaced, credited, rejected or closed." },
      ]);
    const rows = await this.db.tx.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
      SELECT r.id::text AS id, r.rma_no, r.item_id::text AS item_id, i.item_code, i.name AS item_name, r.qty::float8 AS qty, r.supplier, r.supplier_party_id::text AS supplier_party_id, r.status, r.reason,
        r.movement_id::text AS movement_id, r.sent_on::text AS sent_on, r.resolved_on::text AS resolved_on, r.resolution_note, r.version, r.created_at
      FROM wh_rma r JOIN warehouse_items i ON i.id = r.item_id
      ${status ? Prisma.sql`WHERE r.status = ${status}` : Prisma.empty}
      ORDER BY r.created_at DESC, r.rma_no DESC LIMIT 500`);
    return { items: rows };
  }

  /** 1517 (WH-11): the active supplier parties for the picker of the RMA form. */
  async rmaSuppliers(auth: AuthContext): Promise<{ items: { id: string; name: string }[] }> {
    await this.access.requireModuleView(auth, "warehouse");
    const rows = await this.db.tx.$queryRaw<{ id: string; name: string }[]>(
      Prisma.sql`SELECT id::text AS id, name FROM external_parties WHERE type = 'supplier' AND is_active ORDER BY name LIMIT 500`,
    );
    return { items: rows };
  }

  /**
   * 1517 (WH-11): the draft of a supplier return from the latest "returned to supplier" quarantine exit of the item (the movement and the quantity of its
   * line) and the supplier of the latest earlier return of that item. Only a suggestion the form fills; nothing is written.
   */
  async rmaPrefill(auth: AuthContext, q: Query): Promise<unknown> {
    await this.access.requireRegions("warehouse", "view");
    const item = oneParam(q, "item_id");
    if (!item || !uuidSchema.safeParse(item).success)
      throw problems.validation([{ path: "/item_id", code: "invalid", message: "item_id is a UUID." }]);
    const ex = await this.db.tx.$queryRaw<{ movement_id: string; qty: number; at: string }[]>(Prisma.sql`
      SELECT m.id::text AS movement_id, l.qty::float8 AS qty, m.created_at::text AS at
      FROM wh_movements m JOIN wh_movement_lines l ON l.movement_id = m.id
      WHERE m.kind = 'quarantine_exit' AND m.exit_kind = 'returned_to_supplier' AND l.item_id = ${item}::uuid AND m.status <> 'cancelled'
        AND NOT EXISTS (SELECT 1 FROM wh_rma r WHERE r.movement_id = m.id)
      ORDER BY m.created_at DESC LIMIT 1`);
    const sup = await this.db.tx.$queryRaw<{ supplier: string; supplier_party_id: string | null }[]>(Prisma.sql`
      SELECT r.supplier, r.supplier_party_id::text AS supplier_party_id FROM wh_rma r WHERE r.item_id = ${item}::uuid ORDER BY r.created_at DESC LIMIT 1`);
    return { movement: ex[0] ?? null, supplier: sup[0]?.supplier ?? null, supplier_party_id: sup[0]?.supplier_party_id ?? null };
  }

  async createRma(auth: AuthContext, raw: unknown): Promise<unknown> {
    await this.access.requireRegions("warehouse", "view");
    const b = parse(rmaCreate, raw);
    return this.call(
      Prisma.sql`SELECT wh_rma_create(${b.item_id}::uuid, ${b.qty}::numeric, ${b.supplier ?? ''}::text, ${b.reason}::text, ${b.movement_id ?? null}::uuid, ${b.sent_on ?? null}::date, ${b.supplier_party_id ?? null}::uuid) AS r`,
    );
  }

  async setRmaStatus(
    auth: AuthContext,
    rawId: string,
    ifMatch: string | undefined,
    raw: unknown,
  ): Promise<unknown> {
    await this.access.requireRegions("warehouse", "view");
    const version =
      ifMatch === undefined || ifMatch.trim() === ""
        ? null
        : parseIfMatch(ifMatch);
    if (!uuidSchema.safeParse(rawId).success)
      throw problems.notFound("Unknown RMA.");
    const b = parse(rmaStatus, raw);
    return this.call(
      Prisma.sql`SELECT wh_rma_set_status(${rawId}::uuid, ${b.status}::text, ${b.note ?? null}::text, ${version}::int) AS r`,
    );
  }

  // ------------------------------------------------------------------ owner data still missing (Q107)
  async configGaps(auth: AuthContext): Promise<unknown> {
    await this.access.requireModuleView(auth, "warehouse");
    const rows = await this.db.tx.$queryRaw<{ j: unknown }[]>(
      Prisma.sql`SELECT wh_config_gaps() AS j`,
    );
    return rows[0]?.j;
  }

  // ------------------------------------------------------------------ TE dispatch (D6)
  async dispatchList(
    q: Query,
  ): Promise<{
    items: unknown[];
    page: { limit: number; next_cursor: string | null };
  }> {
    const regs = await this.access.requireRegions("warehouse", "view");
    const limit = parseLimit(oneParam(q, "limit"));
    const cursor = decodeCursor(oneParam(q, "cursor"), 1);
    const status = oneParam(q, "need_status");
    if (status !== undefined && !NEED_STATUSES.includes(status))
      throw problems.validation([
        {
          path: "/need_status",
          code: "invalid",
          message: "complete, short, pending_configuration or not_applicable.",
        },
      ]);
    const region = oneParam(q, "region_id");
    if (region !== undefined && !/^[1-9][0-9]{0,3}$/.test(region))
      throw problems.validation([
        {
          path: "/region_id",
          code: "invalid",
          message: "region_id is a number.",
        },
      ]);
    const conds: Prisma.Sql[] = [
      Prisma.sql`s.is_active`,
      // Q281: a site whose overall status is Cancelled is left out of the list (and of any need total built from it); its own site page still shows it
      Prisma.sql`s.overall_status <> 'cancelled'`,
      Prisma.sql`(s.scope_te_full = 'yes' OR s.scope_te_ip_router_only = 'yes')`,
    ];
    if (regs !== null)
      conds.push(Prisma.sql`s.region_id = ANY(${regs}::int[])`);
    if (region !== undefined)
      conds.push(Prisma.sql`s.region_id = ${Number(region)}::int`);
    const text = oneParam(q, "q");
    if (text)
      conds.push(
        Prisma.sql`strpos(lower(s.site_code), lower(${text}::text)) > 0`,
      );
    if (cursor)
      conds.push(
        Prisma.sql`s.site_code COLLATE "C" > ${cursor[0] as string}::text`,
      );
    const where = Prisma.join(conds, " AND ");
    const rows = await this.db.tx.$queryRaw<
      { site_code: string; d: Record<string, unknown> | null }[]
    >(
      status === undefined
        ? Prisma.sql`
          SELECT x.site_code, wh_site_dispatch(x.id) - 'lines' AS d
          FROM (SELECT s.id, s.site_code FROM sites s WHERE ${where} ORDER BY s.site_code COLLATE "C" LIMIT ${limit + 1}) x
          ORDER BY x.site_code COLLATE "C"`
        : Prisma.sql`
          SELECT y.site_code, y.d FROM (
            SELECT s.site_code, wh_site_dispatch(s.id) - 'lines' AS d FROM sites s WHERE ${where}) y
          WHERE y.d ->> 'need_status' = ${status}::text
          ORDER BY y.site_code COLLATE "C" LIMIT ${limit + 1}`,
    );
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    return {
      items: page.map((r) => r.d).filter((d) => d !== null),
      page: {
        limit,
        next_cursor:
          rows.length > limit && last ? encodeCursor([last.site_code]) : null,
      },
    };
  }

  async dispatchSite(rawSite: string): Promise<unknown> {
    const regs = await this.access.requireRegions("warehouse", "view");
    if (!uuidSchema.safeParse(rawSite).success)
      throw problems.notFound(
        "The site does not exist or is not visible to you.",
      );
    const rows = await this.db.tx.$queryRaw<{ d: unknown }[]>(Prisma.sql`
      SELECT wh_site_dispatch(s.id) AS d FROM sites s
      WHERE s.id = ${rawSite}::uuid ${regs === null ? Prisma.empty : Prisma.sql`AND s.region_id = ANY(${regs}::int[])`}`);
    if (!rows[0]?.d)
      throw problems.notFound(
        "The site does not exist or is not visible to you.",
      );
    return rows[0].d;
  }

  // ------------------------------------------------------------------ CW PAC quantity source (RG-ASB, migration 2912)
  /** Where the CW PAC form takes its quantities: as_built (default) or net, with its version. */
  async getPacSettings(auth: AuthContext): Promise<Record<string, unknown>> {
    await this.access.requireModuleView(auth, "warehouse");
    return this.call(Prisma.sql`SELECT pac_qty_source_json() AS r`);
  }

  async putPacSettings(ifMatch: string | undefined, raw: unknown): Promise<Record<string, unknown> & { version: number }> {
    const version = ifMatch === undefined || ifMatch.trim() === "" ? null : parseIfMatch(ifMatch);
    await this.access.requireAdmin("warehouse_items", "edit");
    const b = parse(pacPut, raw);
    return this.call(
      Prisma.sql`SELECT admin_save_pac_qty_source(${b.qty_source}::text, ${b.reason}::text, ${version}::int) AS r`,
    );
  }
}
