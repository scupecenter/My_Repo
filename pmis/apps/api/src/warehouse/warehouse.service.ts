import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { z } from "zod";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { StepUpService } from "../auth/step-up.service";
import {
  decodeCursor,
  encodeCursor,
  likePattern,
  parseLimit,
} from "../common/cursor";
import { mapDbError } from "../common/db-errors";
import { parseIfMatch } from "../common/etag";
import { ProblemException, problems } from "../common/problem";
import { TS_TEXT, boolParam, oneParam, Query } from "../common/query";
import { parse, uuidSchema } from "../common/zod";
import { DbService } from "../db/db.service";
import { TaskViewService } from "../workflow/task-view.service";
import { FilterCatalogService } from "../views/filter-catalog.service";
import { averageCosts, stockValueTotals, valuationState, type ValuationState } from "./valuation";

const reason = z.string().trim().min(3).max(1000);
// Q107 (migration 0053): a need rule is confirmed only when the owner gave its quantity; otherwise it is pending configuration and never counts.
const quantityRule = z
  .object({
    per: z.enum(["te_site", "rf_sector", "mw_half_link"]).optional(),
    wl_vendor: z.string().trim().min(1).max(60).optional(),
    group: z
      .string()
      .regex(/^[A-Z0-9][A-Z0-9_-]{0,39}$/)
      .optional(),
  })
  .strict();
const appliesWhen = z
  .object({
    scope: z.array(z.enum(["te_full", "router_only"])).max(2).optional(),
    delivery_scenario: z
      .array(
        z.enum(["new_build", "expansion", "hot_swap", "cold_swap", "relocation"]),
      )
      .max(5)
      .optional(),
    region_ids: z.array(z.number().int().min(1).max(9999)).max(20).optional(),
  })
  .strict();
/** N-101 (0851): one gate pass of a posted warehouse document. */
const gateLogInput = z
  .object({
    movement_id: z.guid(),
    direction: z.enum(["in", "out"]),
    vehicle: z.string().trim().max(80).optional(),
    driver: z.string().trim().max(120).optional(),
    note: z.string().trim().max(500).optional(),
    passed_at: z.string().datetime({ offset: true }).optional(),
  })
  .strict();
const needRule = z
  .object({
    id: z.guid().optional(),
    need_unit: z.string().trim().min(1).max(80),
    quantity: z.number().min(0).nullable().optional(),
    status: z.enum(["confirmed", "pending_configuration"]).optional(),
    quantity_rule: quantityRule.nullable().optional(),
    applies_when: appliesWhen.nullable().optional(),
  })
  .strict()
  .refine((r) => r.status !== "confirmed" || typeof r.quantity === "number", {
    message: "A confirmed need has a quantity.",
    path: ["quantity"],
  });
const itemFields = {
  name_en: z.string().trim().min(2).max(200),
  name_ar: z.string().trim().min(1).max(200).nullable(),
  uom: z.string().trim().min(1).max(20),
  category: z.string().trim().min(1).max(60).nullable(),
  serial_tracked: z.boolean(),
  manufacturer: z.string().trim().min(1).max(200).nullable(),
  contract_qty: z.number().min(0).nullable(),
  planned_delivery_date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable(),
  expiry_date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable(),
  progress_item_code: z.string().trim().min(1).max(60).nullable(),
  need_rules: z.array(needRule).max(50),
  code_source: z.enum(["master", "internal_provisional"]),
  is_active: z.boolean(),
};
const itemCreate = z
  .object({
    ...itemFields,
    code: z.string().regex(/^[A-Z0-9][A-Z0-9_-]{1,40}$/),
    reason,
  })
  .partial({
    name_ar: true,
    serial_tracked: true,
    category: true,
    manufacturer: true,
    contract_qty: true,
    planned_delivery_date: true,
    expiry_date: true,
    progress_item_code: true,
    need_rules: true,
    code_source: true,
    is_active: true,
  })
  .strict();
/** P6: the values of the custom columns of an item (field_definitions of warehouse_item): a code to a text, number, yes/no, or null to clear. The DB trigger checks them. */
const customValues = z.record(z.string().regex(/^[a-z][a-z0-9_]{1,40}$/), z.union([z.string().max(2000), z.number(), z.boolean(), z.null()]));
const itemColumnBody = z
  .object({
    label_en: z.string().trim().min(1).max(120),
    label_ar: z.string().trim().max(120).nullable(),
    data_type: z.enum(["text", "number", "date", "bool"]),
    required: z.boolean(),
    section: z.string().trim().max(60).nullable(),
    sort_order: z.number().int().min(0).max(100000),
    in_templates: z.boolean(),
    in_exports: z.boolean(),
    in_list_filters: z.boolean(),
    is_active: z.boolean(),
    reason,
  })
  .partial()
  .strict();
const itemColumnCreate = itemColumnBody.extend({ code: z.string().regex(/^[a-z][a-z0-9_]{1,40}$/) }).strict();
const itemPatch = z
  .object({ ...itemFields, custom: customValues, reason })
  .partial({
    name_en: true,
    name_ar: true,
    uom: true,
    category: true,
    serial_tracked: true,
    manufacturer: true,
    contract_qty: true,
    planned_delivery_date: true,
    expiry_date: true,
    progress_item_code: true,
    need_rules: true,
    code_source: true,
    is_active: true,
    custom: true,
  })
  .strict()
  .refine((b) => Object.keys(b).length >= 2, {
    message: "Change at least one field.",
    path: [],
  });

const valuationBody = z.object({ enabled: z.boolean(), reason }).strict();
interface SerialRow {
  id: string; serial_no: string; status: string | null; pl_invoice_no: string | null; dn_no: string | null; rn_no: string | null; return_condition: string | null;
  dispatch_date: string | null; item_id: string; item_code: string; item_name: string; site_code: string | null;
}
/** The statuses warehouse_serials already holds, in the words of the serial control: in stock, issued, faulty, scrapped (plus returned to supplier). */
const SERIAL_STATE: Record<string, string> = {
  "In Stock": "in_stock",
  Dispatched: "issued",
  Returned: "faulty",
  "Written Off": "scrapped",
  "Returned to Supplier": "returned_to_supplier",
};
const MOVEMENT_TYPES = [
  "te_dn",
  "cw_dn",
  "te_rn",
  "cw_rn",
  "pl",
  "open",
  "adj",
] as const;
const line = z
  .object({
    item_id: z.guid(),
    qty: z.number().refine((n) => n !== 0, "The quantity cannot be zero."),
    qty_approved: z.number().positive().nullable().optional(),
    condition: z.enum(["Good", "Faulty", "Damaged"]).nullable().optional(),
    serials: z.array(z.string().trim().min(1).max(80)).max(5000).optional(),
    // 1497: the price of one unit, receipt lines (PL, OPEN) only and only while the valuation setting is on; the database refuses it otherwise
    unit_cost: z.number().min(0).max(999999999).nullable().optional(),
    /** 1510: optional lots of the line (only while the warehouse lots option is on; the database refuses them otherwise). */
    /** 3822: optional lots of the line (only while the warehouse lots option is on; the database refuses them otherwise). */
    lots: z
      .array(
        z
          .object({
            lot_no: z.string().trim().min(1).max(60),
            expiry_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
            qty: z.number().positive(),
          })
          .strict(),
      )
      .min(1)
      .max(200)
      .optional(),
  })
  .strict();
const movementInput = z
  .object({
    record_type: z.enum(MOVEMENT_TYPES),
    site_id: z.guid().optional(),
    /** 1594: the store the document moves stock in or out of (optional; the database refuses an unknown or switched-off store). */
    store_id: z.guid().optional(),
    doc_no: z.string().trim().min(1).max(80).optional(),
    doc_date: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
    txn_status: z
      .enum(["Approved", "Dispatched", "Received", "Cancelled"])
      .optional(),
    condition: z.enum(["Good", "Faulty", "Damaged"]).optional(),
    reason: z.string().trim().min(1).max(200).optional(),
    remark: z.string().trim().min(1).max(2000).optional(),
    procurement_order_id: z.string().trim().min(1).max(64).optional(),
    lines: z.array(line).min(1).max(500),
  })
  .strict();
// Q270 (migration 0067): a quarantine exit takes quarantined stock out again. repaired = back to the available stock (ADJ), written_off = gone (ADJ),
// returned_to_supplier = out to the vendor (DN to the vendor, record type sup_dn). A reason is required; the document is approved by L2 like any other.
const EXIT_KINDS = ["repaired", "written_off", "returned_to_supplier"] as const;
const exitLine = z
  .object({
    item_id: z.guid(),
    qty: z.number().positive(),
    serials: z.array(z.string().trim().min(1).max(80)).max(5000).optional(),
  })
  .strict();
const exitInput = z
  .object({
    exit_kind: z.enum(EXIT_KINDS),
    reason: z.string().trim().min(3).max(500),
    doc_no: z.string().trim().min(1).max(80).optional(),
    doc_date: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
    remark: z.string().trim().min(1).max(2000).optional(),
    lines: z.array(exitLine).min(1).max(500),
  })
  .strict();
const cancelInput = z
  .object({ reason, confirm_text: z.string().optional() })
  .passthrough();

interface ItemRow {
  id: string;
  code: string;
  name_en: string;
  name_ar: string | null;
  uom: string;
  category: string | null;
  serial_tracked: boolean;
  manufacturer: string | null;
  contract_qty: number | null;
  planned_delivery_date: string | null;
  expiry_date: string | null;
  progress_item_code: string | null;
  is_active: boolean;
  version: number;
  as_built_item_code: string | null;
  code_source: string;
  need_rules: unknown;
  custom: Record<string, unknown>;
  deletable: boolean;
}

const ITEM_SELECT = Prisma.sql`
  SELECT i.id::text AS id, i.item_code AS code, i.name AS name_en, i.name_ar, i.unit AS uom, i.item_group AS category, i.serialised AS serial_tracked, i.manufacturer,
    i.contract_qty::float8 AS contract_qty, i.planned_delivery_date::text AS planned_delivery_date, i.expiry_date::text AS expiry_date, i.progress_item_code, i.code_source, i.is_active, i.version,
    (SELECT ab.code FROM as_built_items ab WHERE ab.warehouse_item_id = i.id) AS as_built_item_code,
    coalesce((SELECT jsonb_agg(jsonb_build_object('id', n.id, 'need_unit', n.need_unit, 'quantity', n.quantity::float8, 'status', n.status, 'quantity_rule', n.quantity_rule, 'applies_when', n.applies_when)
                              ORDER BY n.sort_order, n.id) FROM warehouse_item_need_rules n WHERE n.item_id = i.id), '[]'::jsonb) AS need_rules,
    coalesce(i.custom, '{}'::jsonb) AS custom, wh_item_deletable(i.id) AS deletable
  FROM warehouse_items i`;

interface MovementRow {
  id: string;
  record_type: string;
  kind: string;
  status: string;
  site_id: string | null;
  site_code: string | null;
  store_id: string | null;
  store_code: string | null;
  region_id: number | null;
  form_id: string | null;
  cancel_reason: string | null;
  created_by: string | null;
  created_at: Date;
  posted_at: Date | null;
  version: number;
  doc_no: string | null;
  register_record_id: string | null;
  reserved: boolean;
  doc_no_locked: boolean;
  sequence_key: string | null;
  doc_date: string | null;
  exit_kind: string | null;
  exit_reason: string | null;
  lines: unknown;
  ts: string;
}

const MOVEMENT_SELECT = Prisma.sql`
  SELECT m.id::text AS id, m.record_type, m.kind, m.status, m.site_id::text AS site_id, s.site_code, m.region_id, m.form_id::text AS form_id, m.cancel_reason,
    m.created_by::text AS created_by, m.created_at, m.posted_at, m.version,
    m.store_id::text AS store_id, (SELECT st.code FROM wh_stores st WHERE st.id = m.store_id) AS store_code,
    (SELECT r.data ->> 'doc_no' FROM register_records r WHERE r.entity_id = m.entity_id ORDER BY r.version_no DESC LIMIT 1) AS doc_no,
    (SELECT r.id::text FROM register_records r WHERE r.entity_id = m.entity_id ORDER BY r.version_no DESC LIMIT 1) AS register_record_id,
    (m.status = 'posted' AND m.doc_no IS NOT NULL) AS doc_no_locked, m.sequence_key, m.exit_kind,
    CASE WHEN m.exit_kind IS NULL THEN NULL ELSE (SELECT r.data ->> 'exit_reason' FROM register_records r WHERE r.entity_id = m.entity_id ORDER BY r.version_no DESC LIMIT 1) END AS exit_reason,
    coalesce(m.doc_date::text, (SELECT r.data ->> 'doc_date' FROM register_records r WHERE r.entity_id = m.entity_id ORDER BY r.version_no DESC LIMIT 1)) AS doc_date,
    (m.status = 'pending' AND (m.kind = 'issue' OR (m.kind = 'adjustment' AND EXISTS (SELECT 1 FROM wh_movement_lines x WHERE x.movement_id = m.id AND x.qty < 0)))) AS reserved,
    coalesce((SELECT jsonb_agg(jsonb_build_object('item_id', l.item_id, 'item_code', w.item_code, 'description', w.name, 'uom', w.unit, 'qty', l.qty::float8,
                'qty_approved', l.qty_approved::float8, 'condition', l.condition, 'serials', to_jsonb(l.serials), 'unit_cost', l.unit_cost::float8,

                'qty_approved', l.qty_approved::float8, 'condition', l.condition, 'serials', to_jsonb(l.serials),
                'lots', coalesce((SELECT jsonb_agg(jsonb_build_object('lot_no', o.lot_no, 'expiry_date', o.expiry_date, 'qty', o.qty::float8) ORDER BY o.expiry_date NULLS LAST, o.lot_no)
                                  FROM wh_movement_lots o WHERE o.line_id = l.id), '[]'::jsonb)) ORDER BY l.sort_order)
              FROM wh_movement_lines l JOIN warehouse_items w ON w.id = l.item_id WHERE l.movement_id = m.id), '[]'::jsonb) AS lines,
    ${Prisma.raw(TS_TEXT("m.created_at"))} AS ts
  FROM wh_movements m LEFT JOIN sites s ON s.id = m.site_id`;

/**
 * Warehouse (spec 3.8, owner-answers-2026-11-04.md "Warehouse link"): the item master (data, edited by the System Admin or a delegate), derived stock, and the movements
 * (DN / RN / PL / OPEN / ADJ documents with lines). A movement is a record of the Warehouse register: it is submitted, reviewed and approved through
 * /registers/warehouse/records/{id}/...; the stock posts on the final approval and a void releases the reservation.
 */
@Injectable()
export class WarehouseService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
    private readonly view: TaskViewService,
    private readonly filters: FilterCatalogService,
  ) {}

  /** The database decides; a savepoint keeps the request transaction usable after a refusal. */
  private async call<T>(auth: AuthContext, sql: Prisma.Sql): Promise<T> {
    await this.db.tx.$executeRaw`SAVEPOINT wh_call`;
    try {
      const rows = await this.db.tx.$queryRaw<{ r: T }[]>(sql);
      const r = rows[0]?.r;
      if (r === undefined || r === null)
        throw new ProblemException(500, "internal_error", {});
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT wh_call`;
      return r;
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const p = mapDbError(e);
      if (!p) throw e;
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT wh_call`;
      if (p.code === "step_up_required") {
        throw new ProblemException(401, "step_up_required", {
          detail: "Confirm your password to continue.",
          step_up_method:
            auth.session.authMethod === "local" ? "password" : "m365",
        });
      }
      throw p;
    }
  }

  // ------------------------------------------------------------------ item master
  async listItems(
    auth: AuthContext,
    q: Query,
  ): Promise<{
    items: ItemRow[];
    page: { limit: number; next_cursor: string | null };
  }> {
    await this.access.requireModuleView(auth, "warehouse");
    const limit = parseLimit(oneParam(q, "limit"));
    const cursor = decodeCursor(oneParam(q, "cursor"), 1);
    const conds: Prisma.Sql[] = [Prisma.sql`true`];
    const text = oneParam(q, "q");
    if (text)
      conds.push(
        Prisma.sql`(i.item_code ILIKE ${likePattern(text)} OR i.name ILIKE ${likePattern(text)} OR i.name_ar ILIKE ${likePattern(text)})`,
      );
    const category = oneParam(q, "category");
    if (category) conds.push(Prisma.sql`i.item_group = ${category}`);
    if (!boolParam(q, "include_inactive")) conds.push(Prisma.sql`i.is_active`);
    if (cursor)
      conds.push(Prisma.sql`i.item_code COLLATE "C" > ${cursor[0] as string}`);
    const rows = await this.db.tx.$queryRaw<ItemRow[]>(
      Prisma.sql`${ITEM_SELECT} WHERE ${Prisma.join(conds, " AND ")} ORDER BY i.item_code COLLATE "C" LIMIT ${limit + 1}`,
    );
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    return {
      items: page,
      page: {
        limit,
        next_cursor:
          rows.length > limit && last ? encodeCursor([last.code]) : null,
      },
    };
  }

  async getItem(auth: AuthContext, rawId: string): Promise<ItemRow> {
    await this.access.requireModuleView(auth, "warehouse");
    const id = parse(uuidSchema, rawId);
    const rows = await this.db.tx.$queryRaw<ItemRow[]>(
      Prisma.sql`${ITEM_SELECT} WHERE i.id = ${id}::uuid`,
    );
    if (!rows[0]) throw problems.notFound("The item does not exist.");
    return rows[0];
  }

  /** Item 4 (0.15.1492): the serial numbers of one item, for per-serial QR labels. Read only; the region rows policies of warehouse_serials apply. At most 2000, by serial. */
  async listSerials(auth: AuthContext, rawId: string): Promise<{ items: { id: string; serial_no: string; status: string | null; site_code: string | null }[]; truncated: boolean }> {
    await this.access.requireModuleView(auth, "warehouse");
    const id = parse(uuidSchema, rawId);
    const rows = await this.db.tx.$queryRaw<{ id: string; serial_no: string; status: string | null; site_code: string | null }[]>(
      Prisma.sql`SELECT s.id::text AS id, s.serial_no, s.status, st.site_code FROM warehouse_serials s LEFT JOIN sites st ON st.id = s.site_id WHERE s.item_id = ${id}::uuid ORDER BY s.serial_no LIMIT 2001`,
    );
    return { items: rows.slice(0, 2000), truncated: rows.length > 2000 };
  }

  private toPatch(b: Record<string, unknown>): Record<string, unknown> {
    const patch = { ...b };
    delete patch.reason;
    return patch;
  }

  async createItem(auth: AuthContext, raw: unknown): Promise<ItemRow> {
    await this.access.requireAdmin("warehouse_items", "edit");
    const b = parse(itemCreate, raw);
    if (!b.name_en || !b.uom) {
      throw problems.validation([
        ...(!b.name_en
          ? [
              {
                path: "/name_en",
                code: "required",
                message: "The name is required.",
              },
            ]
          : []),
        ...(!b.uom
          ? [
              {
                path: "/uom",
                code: "required",
                message: "The unit is required.",
              },
            ]
          : []),
      ]);
    }
    const out = await this.call<{ id: string }>(
      auth,
      Prisma.sql`SELECT admin_save_warehouse_item(NULL::uuid, ${JSON.stringify(this.toPatch(b))}::jsonb, ${b.reason}::text, NULL::int) AS r`,
    );
    return this.getItem(auth, out.id);
  }

  async updateItem(
    auth: AuthContext,
    rawId: string,
    ifMatch: string | undefined,
    raw: unknown,
  ): Promise<ItemRow> {
    const version = parseIfMatch(ifMatch);
    await this.access.requireAdmin("warehouse_items", "edit");
    const id = parse(uuidSchema, rawId);
    const b = parse(itemPatch, raw);
    const exists = await this.db.tx.$queryRaw<{ id: string }[]>(
      Prisma.sql`SELECT id::text FROM warehouse_items WHERE id = ${id}::uuid`,
    );
    if (!exists[0]) throw problems.notFound("The item does not exist.");
    const { custom, ...core } = b;
    const hasCore = Object.keys(this.toPatch(core)).length > 0;
    let seen: number | null = version ?? null;
    if (hasCore) {
      const r = await this.call<{ version: number }>(
        auth,
        Prisma.sql`SELECT admin_save_warehouse_item(${id}::uuid, ${JSON.stringify(this.toPatch(core))}::jsonb, ${b.reason}::text, ${version}::int) AS r`,
      );
      seen = r.version;
    }
    if (custom && Object.keys(custom).length) {
      // P6: the custom column values go through the same endpoint, reason and If-Match; the item version moves once more
      await this.call(
        auth,
        Prisma.sql`SELECT admin_save_warehouse_item_custom(${id}::uuid, ${JSON.stringify(custom)}::jsonb, ${b.reason}::text, ${seen}::int) AS r`,
      );
    }
    return this.getItem(auth, id);
  }

  /** 0160: a real delete of an item with no data (admin, reason, audited, version check); an item with data answers 409 item_in_use and can only be deactivated. */
  async deleteItem(auth: AuthContext, rawId: string, ifMatch: string | undefined, reason: unknown): Promise<{ id: string; deleted: true }> {
    const version = parseIfMatch(ifMatch);
    await this.access.requireAdmin("warehouse_items", "edit");
    const id = parse(uuidSchema, rawId);
    const why = parse(z.string().trim().min(3).max(500), reason);
    try {
      return await this.call<{ id: string; deleted: true }>(
        auth,
        Prisma.sql`SELECT admin_delete_warehouse_item(${id}::uuid, ${why}::text, ${version}::int) AS r`,
      );
    } catch (e) {
      // the shared mapping answers item_in_use with 422 (other rules); here it is a conflict with the item's data
      if (e instanceof ProblemException && e.code === "item_in_use") throw new ProblemException(409, "item_in_use", e.opts);
      throw e;
    }
  }

  /** 0567: audit-fed history of one item, newest first, with the field changes. */
  async itemHistory(auth: AuthContext, rawId: string): Promise<unknown[]> {
    const id = parse(uuidSchema, rawId);
    return this.call<unknown[]>(
      auth,
      Prisma.sql`SELECT wh_item_history(${id}::uuid) AS r`,
    );
  }

  // ------------------------------------------------------------------ P6: custom columns of the item master (field_definitions of warehouse_item)
  async itemColumns(auth: AuthContext, q: Query): Promise<{ items: unknown[] }> {
    const all = boolParam(q, "include_inactive");
    if (all) await this.access.requireAdmin("fields", "edit");
    else await this.access.requireModuleView(auth, "warehouse");
    const items = await this.call<unknown[]>(
      auth,
      Prisma.sql`SELECT item_fields_json('warehouse_item', ${all}::boolean) AS r`,
    );
    return { items };
  }

  async createItemColumn(auth: AuthContext, raw: unknown): Promise<unknown> {
    await this.access.requireAdmin("fields", "edit");
    const { code, reason: why, ...patch } = parse(itemColumnCreate, raw);
    return this.call(
      auth,
      Prisma.sql`SELECT admin_item_field_save('warehouse_item', ${code}::text, true, ${JSON.stringify(patch)}::jsonb, ${why ?? ""}::text, NULL::int) AS r`,
    );
  }

  async updateItemColumn(
    auth: AuthContext,
    code: string,
    ifMatch: string | undefined,
    raw: unknown,
  ): Promise<unknown> {
    const version = parseIfMatch(ifMatch);
    await this.access.requireAdmin("fields", "edit");
    const { reason: why, ...patch } = parse(itemColumnBody, raw);
    return this.call(
      auth,
      Prisma.sql`SELECT admin_item_field_save('warehouse_item', ${code}::text, false, ${JSON.stringify(patch)}::jsonb, ${why ?? ""}::text, ${version}::int) AS r`,
    );
  }

  // ------------------------------------------------------------------ stock
  async stock(
    auth: AuthContext,
    q: Query,
  ): Promise<{
    items: unknown[];
    valuation: { enabled: boolean; total_value: number | null };
    page: { limit: number; next_cursor: string | null };
  }> {
    const regs = await this.access.requireRegions("warehouse", "view");
    const limit = parseLimit(oneParam(q, "limit"));
    const cursor = decodeCursor(oneParam(q, "cursor"), 1);
    const item = oneParam(q, "item_id");
    const site = oneParam(q, "site_id");
    if (item !== undefined && !uuidSchema.safeParse(item).success)
      throw problems.validation([
        { path: "/item_id", code: "invalid", message: "item_id is a uuid." },
      ]);
    if (site !== undefined) {
      if (!uuidSchema.safeParse(site).success)
        throw problems.validation([
          { path: "/site_id", code: "invalid", message: "site_id is a uuid." },
        ]);
      const s = await this.db.tx.$queryRaw<{ id: string }[]>(
        Prisma.sql`SELECT id::text FROM sites WHERE id = ${site}::uuid ${regs === null ? Prisma.empty : Prisma.sql`AND region_id = ANY(${regs}::int[])`}`,
      );
      if (!s[0])
        throw problems.notFound(
          "The site does not exist or is not visible to you.",
        );
    }
    const text = oneParam(q, "q");
    const conds: Prisma.Sql[] = [Prisma.sql`true`];
    if (text)
      conds.push(
        Prisma.sql`(i.item_code ILIKE ${likePattern(text)} OR i.name ILIKE ${likePattern(text)})`,
      );
    if (cursor)
      conds.push(Prisma.sql`i.item_code COLLATE "C" > ${cursor[0] as string}`);
    const rows = await this.db.tx.$queryRaw<
      {
        item_id: string;
        item_code: string;
        item_name: string;
        uom: string;
        on_hand: number;
        reserved: number;
        pending_issue: number;
        pending_return: number;
        available: number;
        quarantine: number;
        quarantine_pending: number;
      }[]
    >(Prisma.sql`
      SELECT s.item_id::text AS item_id, i.item_code, i.name AS item_name, i.unit AS uom, s.on_hand::float8 AS on_hand, s.reserved::float8 AS reserved,
        s.pending_issue::float8 AS pending_issue, s.pending_return::float8 AS pending_return, s.available::float8 AS available, s.quarantine::float8 AS quarantine,
        s.quarantine_pending::float8 AS quarantine_pending
      FROM wh_stock_levels(${item ?? null}::uuid, ${site ?? null}::uuid) s JOIN warehouse_items i ON i.id = s.item_id
      WHERE ${Prisma.join(conds, " AND ")} ORDER BY i.item_code COLLATE "C" LIMIT ${limit + 1}`);
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    // 1497: with the valuation on, each item carries its average unit cost and its stock value (null when no costed receipt); the central stock has a total
    const val = await valuationState(this.db);
    const costs = val.enabled && !site ? await averageCosts(this.db, page.map((r) => r.item_id)) : new Map<string, number>();
    const totals = val.enabled && !site ? await stockValueTotals(this.db) : null;
    return {
      items: page.map((r) => ({
        ...r,
        site_id: site ?? null,
        ...(val.enabled && !site ? { avg_unit_cost: costs.get(r.item_id) ?? null, stock_value: costs.has(r.item_id) ? r.on_hand * costs.get(r.item_id)! : null } : {}),
      })),
      valuation: { enabled: val.enabled, total_value: totals ? totals.total : null },
      page: {
        limit,
        next_cursor:
          rows.length > limit && last ? encodeCursor([last.item_code]) : null,
      },
    };
  }

  // ------------------------------------------------------------------ valuation (1497)
  /** GET /warehouse/valuation: whether unit costs and the stock value are on (any user of the Warehouse module). */
  async getValuation(auth: AuthContext): Promise<ValuationState> {
    await this.access.requireModuleView(auth, "warehouse");
    return valuationState(this.db);
  }

  /** PUT /warehouse/valuation: System Admin, reason, If-Match; the database writes the audit row. */
  async setValuation(
    auth: AuthContext,
    ifMatch: string | undefined,
    raw: unknown,
  ): Promise<ValuationState> {
    const b = parse(valuationBody, raw);
    const version = parseIfMatch(ifMatch);
    await this.stepUp.require(auth); // like the other System Admin switches (passkeys)
    return this.call<ValuationState>(
      auth,
      Prisma.sql`SELECT admin_set_wh_valuation(${b.enabled}::boolean, ${b.reason}::text, ${version}::int) AS r`,
    );
  }

  // ------------------------------------------------------------------ serial lookup (1497)
  /**
   * GET /warehouse/serials/{serial}: one serial with its status, its per-serial history (every non-cancelled document that names it, from the movement lines
   * themselves: no second history table) and the Tools & Equipment record with the same serial number, when the caller may see that register.
   */
  async serialLookup(auth: AuthContext, rawSerial: string): Promise<Record<string, unknown>> {
    const regs = await this.access.requireRegions("warehouse", "view");
    void auth;
    const serial = rawSerial.trim();
    if (serial === "" || serial.length > 80)
      throw problems.validation([{ path: "/serial", code: "invalid", message: "Give the serial number." }]);
    const rows = await this.db.tx.$queryRaw<SerialRow[]>(Prisma.sql`
      SELECT w.id::text AS id, w.serial_no, w.status, w.pl_invoice_no, w.dn_no, w.rn_no, w.return_condition, w.dispatch_date::text AS dispatch_date,
        i.id::text AS item_id, i.item_code, i.name AS item_name, s.site_code
      FROM warehouse_serials w JOIN warehouse_items i ON i.id = w.item_id LEFT JOIN sites s ON s.id = w.site_id
      WHERE lower(w.serial_no) = lower(${serial}) ${regs === null ? Prisma.empty : Prisma.sql`AND (w.site_id IS NULL OR s.region_id = ANY(${regs}::int[]))`} LIMIT 1`);
    const w = rows[0];
    if (!w) throw problems.notFound("No such serial number, or it is not visible to you.");
    const history = await this.db.tx.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
      SELECT m.id::text AS movement_id, m.record_type, m.kind, m.status, s.site_code, li.condition,
        (SELECT r.data ->> 'doc_no' FROM register_records r WHERE r.entity_id = m.entity_id ORDER BY r.version_no DESC LIMIT 1) AS doc_no,
        coalesce(m.posted_at, m.created_at) AS at
      FROM wh_movement_lines li JOIN wh_movements m ON m.id = li.movement_id LEFT JOIN sites s ON s.id = m.site_id
      WHERE li.item_id = ${w.item_id}::uuid AND ${w.serial_no}::text = ANY(li.serials) AND m.status <> 'cancelled'
        ${regs === null ? Prisma.empty : Prisma.sql`AND (m.site_id IS NULL OR s.region_id = ANY(${regs}::int[]))`}
      ORDER BY coalesce(m.posted_at, m.created_at), m.created_at`);
    return {
      serial_no: w.serial_no,
      state: SERIAL_STATE[w.status ?? ""] ?? "other",
      status: w.status,
      item: { id: w.item_id, code: w.item_code, name: w.item_name },
      site_code: w.site_code,
      pl_invoice_no: w.pl_invoice_no,
      dn_no: w.dn_no,
      rn_no: w.rn_no,
      return_condition: w.return_condition,
      dispatch_date: w.dispatch_date,
      history,
      equipment: await this.equipmentOf(auth, w.serial_no),
    };
  }

  /** The Tools & Equipment record (register tools_equipment, the one in force) whose Serial No. is this serial; null when none or when the caller may not see that register. */
  private async equipmentOf(auth: AuthContext, serial: string): Promise<Record<string, unknown> | null> {
    let regs: number[] | null;
    try {
      regs = await this.access.requireRegions("tools_equipment", "view");
    } catch (e) {
      if (e instanceof ProblemException) return null;
      throw e;
    }
    const rows = await this.db.tx.$queryRaw<{ id: string; equipment_no: string | null; custodian: string | null; next_due_date: string | null; site_code: string | null; site_id: string | null }[]>(Prisma.sql`
      SELECT r.id::text AS id, r.data ->> 'equipment_no' AS equipment_no, r.data ->> 'custodian' AS custodian, r.data ->> 'next_due_date' AS next_due_date,
        s.site_code, r.site_id::text AS site_id
      FROM register_records r LEFT JOIN sites s ON s.id = r.site_id
      WHERE r.register_key = 'tools_equipment' AND r.is_current AND r.state <> 'voided' AND lower(r.data ->> 'serial_no') = lower(${serial})
        ${regs === null ? Prisma.empty : Prisma.sql`AND r.region_id = ANY(${regs}::int[])`}
      ORDER BY r.id LIMIT 1`);
    const e = rows[0];
    if (!e) return null;
    const refs = e.custodian && uuidSchema.safeParse(e.custodian).success ? await this.view.userRefs([e.custodian]) : new Map();
    return {
      record_id: e.id,
      equipment_no: e.equipment_no,
      site_id: e.site_id,
      site_code: e.site_code,
      next_due_date: e.next_due_date,
      custodian: e.custodian ? refs.get(e.custodian) ?? null : null,
    };
  }

  // ------------------------------------------------------------------ movements
  private async dto(rows: MovementRow[]): Promise<Record<string, unknown>[]> {
    const refs = await this.view.userRefs([
      ...new Set(rows.map((r) => r.created_by).filter((x): x is string => !!x)),
    ]);
    return rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      record_type: r.record_type,
      status: r.status,
      site_id: r.site_id,
      site_code: r.site_code,
      store_id: r.store_id,
      store_code: r.store_code,
      form_id: r.form_id,
      doc_no: r.doc_no,
      doc_no_locked: r.doc_no_locked,
      sequence_key: r.sequence_key,
      doc_date: r.doc_date,
      exit_kind: r.exit_kind,
      exit_reason: r.exit_reason,
      register_record_id: r.register_record_id,
      lines: r.lines,
      reserved: r.reserved,
      cancel_reason: r.cancel_reason,
      ...(r.created_by && refs.get(r.created_by)
        ? { created_by: refs.get(r.created_by) }
        : {}),
      created_at: r.created_at,
      posted_at: r.posted_at,
      version: r.version,
    }));
  }

  private visible(regs: number[] | null): Prisma.Sql {
    return regs === null
      ? Prisma.sql`true`
      : Prisma.sql`(m.is_global OR m.region_id = ANY(${regs}::int[]))`;
  }

  /**
   * N-101 (migration 0851, contract 0.15.851): GET /warehouse/gate-log - the gate passes of the sites in the caller's warehouse
   * regions, newest first, keyset paged. Optional filters: site_id, direction, from/to on passed_at.
   */
  async listGateLog(auth: AuthContext, q: Query): Promise<{ items: unknown[]; page: { limit: number; next_cursor: string | null } }> {
    const regs = await this.access.requireRegions("warehouse", "view");
    void auth;
    const limit = parseLimit(oneParam(q, "limit"));
    const cursor = decodeCursor(oneParam(q, "cursor"), 2);
    const conds: Prisma.Sql[] = [
      regs === null ? Prisma.sql`true` : Prisma.sql`g.region_id = ANY(${regs}::int[])`,
    ];
    const site = oneParam(q, "site_id");
    if (site !== undefined) {
      if (!uuidSchema.safeParse(site).success) throw problems.validation([{ path: "/site_id", code: "invalid", message: "site_id is a uuid." }]);
      conds.push(Prisma.sql`g.site_id = ${site}::uuid`);
    }
    const dir = oneParam(q, "direction");
    if (dir !== undefined) {
      if (dir !== "in" && dir !== "out") throw problems.validation([{ path: "/direction", code: "invalid", message: "direction is in or out." }]);
      conds.push(Prisma.sql`g.direction = ${dir}`);
    }
    if (cursor) conds.push(Prisma.sql`(g.passed_at, g.id) < (${cursor[0] as string}::timestamptz, ${cursor[1] as string}::uuid)`);
    const rows = await this.db.tx.$queryRaw<({ id: string } & Record<string, unknown>)[]>(Prisma.sql`
      SELECT g.id::text, g.movement_id::text, g.direction, g.site_id::text, g.region_id, g.vehicle, g.driver, g.note,
        ${Prisma.raw(TS_TEXT("g.passed_at"))} AS passed_at, m.record_type, m.doc_no AS doc_no, s.site_code,
        ${Prisma.raw(TS_TEXT("g.passed_at"))} AS ts
      FROM wh_gate_log g JOIN wh_movements m ON m.id = g.movement_id JOIN sites s ON s.id = g.site_id
      WHERE ${Prisma.join(conds, " AND ")} ORDER BY g.passed_at DESC, g.id LIMIT ${limit + 1}`);
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const items = rows.slice(0, limit).map(({ ts: _ts, ...r }) => r);
    const next = rows.length > limit && items.length ? encodeCursor([String((rows[limit - 1] as { ts?: string }).ts), String((rows[limit - 1] as { id: string }).id)]) : null;
    return { items, page: { limit, next_cursor: next } };
  }

  /** N-101 (0851): POST /warehouse/gate-log - log one gate pass of a posted delivery or return note (wh_gate_log_add: grant + audit in the database). */
  async addGateLog(auth: AuthContext, raw: unknown): Promise<Record<string, unknown>> {
    await this.access.requireModuleView(auth, "warehouse");
    const b = parse(gateLogInput, raw);
    return this.call<Record<string, unknown>>(auth, Prisma.sql`SELECT wh_gate_log_add(${b.movement_id}::uuid, ${b.direction}::text, ${b.vehicle ?? null}::text, ${b.driver ?? null}::text, ${b.note ?? null}::text, ${b.passed_at ?? null}::timestamptz) AS r`);
  }

  /**
   * N-101 (0851): GET /warehouse/demand - the material need of the sites with open planned tasks in the next `days` days,
   * aggregated per need group from wh_site_need_lines (confirmed lines only count); the central stock sits beside it.
   */
  async demand(auth: AuthContext, q: Query): Promise<Record<string, unknown>> {
    const regs = await this.access.requireRegions("warehouse", "view");
    void auth;
    const days = Number(oneParam(q, "days") ?? "90");
    if (!Number.isInteger(days) || days < 1 || days > 365) throw problems.validation([{ path: "/days", code: "invalid", message: "days is 1 to 365." }]);
    const sites = await this.db.tx.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT DISTINCT s.id::text AS id FROM sites s JOIN task_instances t ON t.site_id = s.id
      WHERE s.is_active AND t.state IN ('open', 'entry', 'in_review', 'in_approval') AND t.planned_date IS NOT NULL
        AND t.planned_date BETWEEN cal_today() AND cal_today() + ${days}::int
        ${regs === null ? Prisma.empty : Prisma.sql`AND s.region_id = ANY(${regs}::int[])`}
      ORDER BY 1 LIMIT 500`);
    interface NeedLine { need_unit: string; need_group: string; rule_status: string; need: number | null; short: number | null; line_status: string; items: { item_id: string; item_code: string; item_name: string }[] }
    const byGroup = new Map<string, { need_unit: string; need_group: string; item: { item_id: string; item_code: string; item_name: string } | null; needed: number; short: number; sites: number; pending: boolean }>();
    for (const site of sites) {
      const lines = await this.db.tx.$queryRaw<NeedLine[]>(Prisma.sql`SELECT * FROM wh_site_need_lines(${site.id}::uuid)`);
      for (const l of lines) {
        const key = `${l.need_unit}|${l.need_group}`;
        const g = byGroup.get(key) ?? { need_unit: l.need_unit, need_group: l.need_group, item: l.items?.[0] ?? null, needed: 0, short: 0, sites: 0, pending: false };
        g.sites += 1;
        if (l.need !== null) g.needed += Number(l.need);
        if (l.short !== null) g.short += Number(l.short);
        if (l.rule_status !== "confirmed" || l.line_status === "pending_configuration") g.pending = true;
        byGroup.set(key, g);
      }
    }
    const items = [...byGroup.values()].sort((a, b) => a.need_unit.localeCompare(b.need_unit) || a.need_group.localeCompare(b.need_group));
    return { days, planned_sites: sites.length, items };
  }

  async listMovements(
    auth: AuthContext,
    q: Query,
  ): Promise<{
    items: unknown[];
    page: { limit: number; next_cursor: string | null };
  }> {
    const regs = await this.access.requireRegions("warehouse", "view");
    void auth;
    const limit = parseLimit(oneParam(q, "limit"));
    const cursor = decodeCursor(oneParam(q, "cursor"), 2);
    const conds: Prisma.Sql[] = [this.visible(regs)];
    const adv = await this.filters.fromQuery("warehouse-movements", q); // the + Filter tree; it narrows beside the region scope above
    if (adv) conds.push(Prisma.sql`(${adv})`);
    const site = oneParam(q, "site_id");
    if (site !== undefined) {
      if (!uuidSchema.safeParse(site).success)
        throw problems.validation([
          { path: "/site_id", code: "invalid", message: "site_id is a uuid." },
        ]);
      conds.push(Prisma.sql`m.site_id = ${site}::uuid`);
    }
    const kind = oneParam(q, "kind");
    if (kind !== undefined) {
      if (!["issue", "return", "receipt", "adjustment", "quarantine_exit"].includes(kind))
        throw problems.validation([
          {
            path: "/kind",
            code: "invalid",
            message:
              "kind is issue, return, receipt, adjustment or quarantine_exit.",
          },
        ]);
      conds.push(Prisma.sql`m.kind = ${kind}`);
    }
    const status = oneParam(q, "status");
    if (status !== undefined) {
      if (!["pending", "posted", "cancelled"].includes(status))
        throw problems.validation([
          {
            path: "/status",
            code: "invalid",
            message: "status is pending, posted or cancelled.",
          },
        ]);
      conds.push(Prisma.sql`m.status = ${status}`);
    }
    const item = oneParam(q, "item_id");
    if (item !== undefined) {
      if (!uuidSchema.safeParse(item).success)
        throw problems.validation([
          { path: "/item_id", code: "invalid", message: "item_id is a uuid." },
        ]);
      conds.push(
        Prisma.sql`EXISTS (SELECT 1 FROM wh_movement_lines x WHERE x.movement_id = m.id AND x.item_id = ${item}::uuid)`,
      );
    }
    if (cursor)
      conds.push(
        Prisma.sql`(m.created_at, m.id) < (${cursor[0] as string}::timestamptz, ${cursor[1] as string}::uuid)`,
      );
    const rows = await this.db.tx.$queryRaw<MovementRow[]>(
      Prisma.sql`${MOVEMENT_SELECT} WHERE ${Prisma.join(conds, " AND ")} ORDER BY m.created_at DESC, m.id DESC LIMIT ${limit + 1}`,
    );
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    return {
      items: await this.dto(page),
      page: {
        limit,
        next_cursor:
          rows.length > limit && last ? encodeCursor([last.ts, last.id]) : null,
      },
    };
  }

  async getMovement(
    auth: AuthContext,
    rawId: string,
  ): Promise<Record<string, unknown>> {
    const regs = await this.access.requireRegions("warehouse", "view");
    void auth;
    if (!uuidSchema.safeParse(rawId).success)
      throw problems.notFound(
        "The movement does not exist or is not visible to you.",
      );
    const rows = await this.db.tx.$queryRaw<MovementRow[]>(
      Prisma.sql`${MOVEMENT_SELECT} WHERE m.id = ${rawId}::uuid AND ${this.visible(regs)}`,
    );
    if (!rows[0])
      throw problems.notFound(
        "The movement does not exist or is not visible to you.",
      );
    return (await this.dto(rows))[0] as Record<string, unknown>;
  }

  /** 1594: GET /warehouse/stock/stores - on hand, reserved and available per item and store (a row with store_id null = movements that name no store). */
  async storeStock(auth: AuthContext, q: Query): Promise<{ items: unknown[] }> {
    await this.access.requireRegions("warehouse", "view");
    void auth;
    const item = oneParam(q, "item_id");
    const store = oneParam(q, "store_id");
    for (const [k, v] of [["item_id", item], ["store_id", store]] as const)
      if (v !== undefined && !uuidSchema.safeParse(v).success) throw problems.validation([{ path: `/${k}`, code: "invalid", message: `${k} is a uuid.` }]);
    const items = await this.db.tx.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
      SELECT s.item_id::text AS item_id, w.item_code, w.name AS item_name, w.unit AS uom, s.store_id::text AS store_id, st.code AS store_code,
             s.on_hand::float8 AS on_hand, s.reserved::float8 AS reserved, s.available::float8 AS available
      FROM wh_store_stock_levels(${item ?? null}::uuid, ${store ?? null}::uuid) s
      JOIN warehouse_items w ON w.id = s.item_id LEFT JOIN wh_stores st ON st.id = s.store_id
      ORDER BY w.item_code, st.code NULLS FIRST LIMIT 1000`);
    return { items };
  }

  /**
   * 1595: GET /warehouse/movements/{id}/pick-list - read-only. The lines of an issue (or an adjustment that takes stock out) in walking order: by the bin text of the item (the bin of the document's store first, then the site bin)
   * (bins on, warehouse_item_bins, the stores the caller may see), items without a bin last. Writes nothing.
   */
  async pickList(auth: AuthContext, rawId: string): Promise<Record<string, unknown>> {
    const regs = await this.access.requireRegions("warehouse", "view");
    void auth;
    if (!uuidSchema.safeParse(rawId).success) throw problems.notFound("The movement does not exist or is not visible to you.");
    const rows = await this.db.tx.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
      SELECT m.id::text AS movement_id, m.record_type, m.kind, m.status, m.site_id::text AS site_id, s.site_code, m.store_id::text AS store_id, st.code AS store_code,
        (SELECT r.data ->> 'doc_no' FROM register_records r WHERE r.entity_id = m.entity_id ORDER BY r.version_no DESC LIMIT 1) AS doc_no,
        public.wh_bins_enabled() AS bins_enabled,
        coalesce((SELECT jsonb_agg(x ORDER BY x.sort_bin NULLS LAST, x.item_code) FROM (
          SELECT w.item_code, w.name AS description, w.unit AS uom, l.qty::float8 AS qty, l.item_id::text AS item_id,
            coalesce((SELECT sb.bin_location FROM public.warehouse_item_store_bins sb WHERE sb.item_id = l.item_id AND sb.store_id = m.store_id AND public.wh_bins_enabled()),
              (SELECT min(b.bin_location) FROM public.warehouse_item_bins b WHERE b.item_id = l.item_id AND public.wh_bins_enabled())) AS sort_bin,
            CASE WHEN public.wh_bins_enabled() THEN coalesce((SELECT jsonb_agg(y.j ORDER BY y.o, y.c) FROM (
              SELECT 0 AS o, st2.code AS c, jsonb_build_object('site_code', st2.code, 'bin_location', sb.bin_location) AS j
                FROM public.warehouse_item_store_bins sb JOIN public.wh_stores st2 ON st2.id = sb.store_id WHERE sb.item_id = l.item_id AND sb.store_id = m.store_id
              UNION ALL
              SELECT 1, bs.site_code, jsonb_build_object('site_code', bs.site_code, 'bin_location', b.bin_location)
                FROM public.warehouse_item_bins b JOIN public.sites bs ON bs.id = b.site_id WHERE b.item_id = l.item_id) y), '[]'::jsonb) ELSE '[]'::jsonb END AS bins
          FROM wh_movement_lines l JOIN warehouse_items w ON w.id = l.item_id
          WHERE l.movement_id = m.id AND (m.kind = 'issue' OR l.qty < 0)) x), '[]'::jsonb) AS lines
      FROM wh_movements m LEFT JOIN sites s ON s.id = m.site_id LEFT JOIN wh_stores st ON st.id = m.store_id
      WHERE m.id = ${rawId}::uuid AND ${this.visible(regs)}`);
    if (!rows[0]) throw problems.notFound("The movement does not exist or is not visible to you.");
    return rows[0];
  }

  async createMovement(
    auth: AuthContext,
    raw: unknown,
  ): Promise<Record<string, unknown>> {
    await this.access.requireModuleView(auth, "warehouse");
    const b = parse(movementInput, raw);
    const isSiteDoc = ["te_dn", "cw_dn", "te_rn", "cw_rn"].includes(
      b.record_type,
    );
    if (isSiteDoc && !b.site_id)
      throw problems.validation([
        {
          path: "/site_id",
          code: "required",
          message: "A delivery or return note needs a site.",
        },
      ]);
    if (!isSiteDoc && b.site_id)
      throw problems.validation([
        {
          path: "/site_id",
          code: "not_site_scoped",
          message: "PL, OPEN and ADJ documents have no site.",
        },
      ]);
    const data: Record<string, unknown> = {};
    for (const k of [
      "doc_no",
      "doc_date",
      "txn_status",
      "condition",
      "reason",
      "remark",
      "procurement_order_id",
    ] as const)
      if (b[k] !== undefined) data[k] = b[k];
    // 1594: the store travels as a transaction setting that wh_create_movement reads (its signature stays as it is); cleared right after the call.
    await this.db.tx.$executeRaw`SELECT set_config('app.wh_store_id', ${b.store_id ?? ""}::text, true)`;
    let id: string;
    try {
      id = await this.call<string>(
        auth,
        Prisma.sql`SELECT wh_create_movement(${b.record_type}::text, ${b.site_id ?? null}::uuid, ${JSON.stringify(data)}::jsonb, ${JSON.stringify(b.lines)}::jsonb)::text AS r`,
      );
    } finally {
      await this.db.tx.$executeRaw`SELECT set_config('app.wh_store_id', '', true)`.catch(() => undefined);
    }
    return this.getMovement(auth, id);
  }

  /** Q270: POST /warehouse/quarantine-exits. The database checks the grant, the quarantined quantity and the serials; L2 approves through the register record. */
  async createQuarantineExit(
    auth: AuthContext,
    raw: unknown,
  ): Promise<Record<string, unknown>> {
    await this.access.requireModuleView(auth, "warehouse");
    const b = parse(exitInput, raw);
    const data: Record<string, unknown> = { exit_reason: b.reason };
    for (const k of ["doc_no", "doc_date", "remark"] as const)
      if (b[k] !== undefined) data[k] = b[k];
    const id = await this.call<string>(
      auth,
      Prisma.sql`SELECT wh_create_quarantine_exit(${b.exit_kind}::text, ${JSON.stringify(data)}::jsonb, ${JSON.stringify(b.lines)}::jsonb)::text AS r`,
    );
    return this.getMovement(auth, id);
  }

  async cancelMovement(
    auth: AuthContext,
    rawId: string,
    ifMatch: string | undefined,
    raw: unknown,
  ): Promise<Record<string, unknown>> {
    const version = parseIfMatch(ifMatch);
    const body = parse(cancelInput, raw ?? {});
    await this.getMovement(auth, rawId);
    await this.stepUp.require(auth);
    await this.call<boolean>(
      auth,
      Prisma.sql`SELECT true AS r FROM (SELECT wh_cancel_movement(${rawId}::uuid, ${version}::int, ${body.reason}::text)) v`,
    );
    return this.getMovement(auth, rawId);
  }
}
