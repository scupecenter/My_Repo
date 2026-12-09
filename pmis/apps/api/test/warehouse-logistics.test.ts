import type { NestExpressApplication } from "@nestjs/platform-express";
import { randomBytes, randomUUID } from "node:crypto";
import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { beginAs, startApp, superDb } from "./helpers";
import { G } from "./reg-helpers";
import { Actor, actor, makeSite, plainAdmin, taskDef } from "./wf-helpers";

/** Migration 0413, contract 0.15.342: reorder limits (admin only, audited, versioned) and supplier returns (RMA: warehouse create right, tracking only). */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let viewer: Actor;
let itemId: string;
const CODE = `RL-${randomBytes(3).toString("hex").toUpperCase()}`;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  viewer = await actor(app, db, { level: "view", grants: G("warehouse", "view"), regions: [1], modules: null });
  const r = await db.query("INSERT INTO warehouse_items (item_code, item_group, name, name_ar) VALUES ($1, 'WL', 'Reorder probe', 'اختبار') RETURNING id", [CODE]);
  itemId = r.rows[0].id;
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe("Reorder limits", () => {
  it("an admin sets a limit with a reason (audited), a viewer reads it and cannot save, a negative level is refused, null clears it", async () => {
    const bad = await admin.api.call("put", `/warehouse/reorder-limits/${itemId}`, { reorder_level: -1, reorder_qty: null, reason: "Bad level" });
    expect(bad.status).toBe(422);
    const ok = await admin.api.call("put", `/warehouse/reorder-limits/${itemId}`, { reorder_level: 5, reorder_qty: 20, reason: "Keep a buffer" });
    expect(ok.status).toBe(200);
    expect(ok.body.reorder_level).toBe(5);
    const rows = await db.query("SELECT after FROM audit_log WHERE action = 'warehouse_reorder_limit_save' ORDER BY id DESC LIMIT 1");
    expect(rows.rows[0]?.after?.reorder_qty).toBe(20);
    const list = await viewer.api.call("get", "/warehouse/reorder-limits?below=true");
    expect(list.status).toBe(200);
    const mine = list.body.items.find((x: { item_id: string }) => x.item_id === itemId);
    expect(mine?.below_reorder).toBe(true);
    expect((await viewer.api.call("put", `/warehouse/reorder-limits/${itemId}`, { reorder_level: 1, reorder_qty: null, reason: "No" })).status).toBe(403);
    const clear = await admin.api.call("put", `/warehouse/reorder-limits/${itemId}`, { reorder_level: null, reorder_qty: null, reason: "Remove the limit" });
    expect(clear.status).toBe(200);
    const after = await viewer.api.call("get", "/warehouse/reorder-limits");
    expect(after.body.items.some((x: { item_id: string }) => x.item_id === itemId)).toBe(false);
  });
});

describe("Suppliers per item (1541)", () => {
  it("lists a supplier, prefers another (one preferred at most), removes one; only supplier parties; a viewer reads only", async () => {
    const mk = async (type: string) => (await db.query(`INSERT INTO external_parties (name, type) VALUES ('Item sup ' || gen_random_uuid()::text, $1) RETURNING id::text AS id`, [type])).rows[0].id as string;
    const a = await mk("supplier"), b = await mk("supplier"), other = await mk("other");
    const put = (p: string, state: string) => admin.api.call("put", `/warehouse/items/${itemId}/suppliers/${p}`, { state, reason: "Sourcing" });
    expect((await put(a, "listed")).status).toBe(200);
    expect((await put(other, "listed")).status).toBe(422);
    expect((await put(a, "preferred")).status).toBe(200);
    expect((await put(b, "preferred")).status).toBe(200);
    const list = (await viewer.api.call("get", `/warehouse/items/${itemId}/suppliers`)).body.items as { supplier_party_id: string; is_preferred: boolean }[];
    expect(list.filter((x) => x.is_preferred).map((x) => x.supplier_party_id)).toEqual([b]);
    expect(list).toHaveLength(2);
    expect((await viewer.api.call("put", `/warehouse/items/${itemId}/suppliers/${a}`, { state: "removed", reason: "Nope" })).status).toBe(403);
    expect((await put(a, "removed")).status).toBe(200);
    expect((await put(a, "removed")).status).toBe(404);
  });
});

describe("Supplier returns (RMA)", () => {
  it("is created with a number, moves sent to replaced to closed, refuses a wrong step, and is refused without the create right", async () => {
    expect((await viewer.api.call("post", "/warehouse/rma", { item_id: itemId, qty: 1, supplier: "Vendor A", reason: "Faulty" })).status).toBe(403);
    const none = await admin.api.call("post", "/warehouse/rma", { item_id: itemId, qty: 0, supplier: "Vendor A", reason: "Faulty" });
    expect(none.status).toBe(422);
    const made = await admin.api.call("post", "/warehouse/rma", { item_id: itemId, qty: 2, supplier: "Vendor A", reason: "Faulty on arrival" });
    expect(made.status).toBe(201);
    expect(made.body.rma_no).toMatch(/^RMA-\d{5}$/);
    expect(made.body.status).toBe("sent");
    const id = made.body.id as string;
    expect((await admin.api.call("post", `/warehouse/rma/${id}/status`, { status: "closed" })).status).toBe(422);
    expect((await admin.api.call("post", `/warehouse/rma/${id}/status`, { status: "replaced", note: "New unit received" })).status).toBe(200);
    const closed = await admin.api.call("post", `/warehouse/rma/${id}/status`, { status: "closed" });
    expect(closed.status).toBe(200);
    expect(closed.body.status).toBe("closed");
    expect((await admin.api.call("post", `/warehouse/rma/${id}/status`, { status: "credited" })).status).toBe(422);
    const list = await viewer.api.call("get", "/warehouse/rma?status=closed");
    expect(list.body.items.some((x: { id: string }) => x.id === id)).toBe(true);
    const stock = await db.query("SELECT count(*)::int AS n FROM wh_movements WHERE created_at > now() - interval '1 minute' AND kind = 'quarantine_exit'");
    expect(stock.rows[0].n).toBe(0);
  });

  it("links a supplier party (migration 1517): the text is filled from its name, an unknown or inactive party is refused", async () => {
    const sup = (await db.query(`INSERT INTO external_parties (name, type) VALUES ('RMA Supplier ' || gen_random_uuid()::text, 'supplier') RETURNING id::text AS id, name`)).rows[0];
    const other = (await db.query(`INSERT INTO external_parties (name, type) VALUES ('RMA Other ' || gen_random_uuid()::text, 'other') RETURNING id::text AS id`)).rows[0];
    const bad = await admin.api.call("post", "/warehouse/rma", { item_id: itemId, qty: 1, supplier_party_id: other.id, reason: "Faulty" });
    expect(bad.status).toBe(422);
    const none = await admin.api.call("post", "/warehouse/rma", { item_id: itemId, qty: 1, reason: "Faulty" });
    expect(none.status).toBe(422);
    const made = await admin.api.call("post", "/warehouse/rma", { item_id: itemId, qty: 1, supplier_party_id: sup.id, reason: "Faulty on arrival" });
    expect(made.status).toBe(201);
    expect(made.body.supplier).toBe(sup.name);
    expect(made.body.supplier_party_id).toBe(sup.id);
    const list = await viewer.api.call("get", "/warehouse/rma");
    expect(list.body.items.find((x: { id: string }) => x.id === made.body.id).supplier_party_id).toBe(sup.id);
    const picker = await viewer.api.call("get", "/warehouse/rma/suppliers");
    expect(picker.body.items.some((x: { id: string }) => x.id === sup.id)).toBe(true);
    expect(picker.body.items.some((x: { id: string }) => x.id === other.id)).toBe(false);
    const pre = await viewer.api.call("get", `/warehouse/rma/prefill?item_id=${itemId}`);
    expect(pre.status).toBe(200);
    expect(pre.body.supplier_party_id).toBe(sup.id);
  });
});

describe("WH-10 field note links, last line and RMA order/region prefill (migration 1592, contract 0.15.1592)", () => {
  it("returns the unit and the last quantity of an item, filtered by type and site; 404 on an unknown item, 422 on a bad type", async () => {
    const site = await makeSite(db, 1, { prefix: "FN" });
    const probe = (await db.query(`INSERT INTO warehouse_items (item_code, item_group, name, unit) VALUES ($1, 'WL', 'Field note probe', 'pcs') RETURNING id`, [`FN-${randomBytes(3).toString("hex").toUpperCase()}`])).rows[0];
    const ent = (await db.query(
      `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, levels_required, data, custom, created_by, level_opened_at)
       VALUES (gen_random_uuid(), 'warehouse', 'te_dn', $1, 1, 1, '{}'::jsonb, '{}'::jsonb, $2, now()) RETURNING id, entity_id`,
      [site.id, admin.user.id])).rows[0];
    const mv = (await db.query(
      `INSERT INTO wh_movements (entity_id, record_id, record_type, kind, status, site_id, region_id, created_by, posted_at)
       VALUES ($1, $2, 'te_dn', 'issue', 'posted', $3, 1, $4, now()) RETURNING id`,
      [ent.entity_id, ent.id, site.id, admin.user.id])).rows[0];
    await db.query(`INSERT INTO wh_movement_lines (movement_id, item_id, qty) VALUES ($1, $2, 7)`, [mv.id, probe.id]);
    const r = await viewer.api.call("get", `/warehouse/movements/last-line?item_id=${probe.id}&record_type=te_dn&site_id=${site.id}`);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ qty: 7, record_type: "te_dn", uom: "pcs" });
    const otherType = await viewer.api.call("get", `/warehouse/movements/last-line?item_id=${probe.id}&record_type=cw_dn`);
    expect(otherType.body.qty).toBeNull();
    const missing = await viewer.api.call("get", `/warehouse/movements/last-line?item_id=${randomUUID()}`);
    expect(missing.status).toBe(404);
    const badType = await viewer.api.call("get", `/warehouse/movements/last-line?item_id=${probe.id}&record_type=nope`);
    expect(badType.status).toBe(422);
  });

  it("prefill adds the supplier of the order on the item's latest document and the region vendor of its latest site movement", async () => {
    const site = await makeSite(db, 1, { prefix: "FO" });
    const probe = (await db.query(`INSERT INTO warehouse_items (item_code, item_group, name, unit) VALUES ($1, 'WL', 'Order prefill probe', 'pcs') RETURNING id`, [`FO-${randomBytes(3).toString("hex").toUpperCase()}`])).rows[0];
    const sup = (await db.query(`INSERT INTO external_parties (name, type) VALUES ('Order Supplier ' || gen_random_uuid()::text, 'supplier') RETURNING id::text AS id, name`)).rows[0];
    const order = (await db.query(
      `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, levels_required, data, custom, created_by, level_opened_at, external_party_id, state, is_current)
       VALUES (gen_random_uuid(), 'procurement', 'po', $1, 1, 1, '{}'::jsonb, '{}'::jsonb, $2, now(), $3, 'approved', true) RETURNING entity_id::text AS entity_id`,
      [site.id, admin.user.id, sup.id])).rows[0];
    const ent = (await db.query(
      `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, levels_required, data, custom, created_by, level_opened_at, state, is_current)
       VALUES (gen_random_uuid(), 'warehouse', 'te_dn', $1, 1, 1, $3::jsonb, '{}'::jsonb, $2, now(), 'approved', true) RETURNING id, entity_id`,
      [site.id, admin.user.id, JSON.stringify({ procurement_order_id: order.entity_id })])).rows[0];
    const mv = (await db.query(
      `INSERT INTO wh_movements (entity_id, record_id, record_type, kind, status, site_id, region_id, created_by, posted_at)
       VALUES ($1, $2, 'te_dn', 'issue', 'posted', $3, 1, $4, now()) RETURNING id`,
      [ent.entity_id, ent.id, site.id, admin.user.id])).rows[0];
    await db.query(`INSERT INTO wh_movement_lines (movement_id, item_id, qty) VALUES ($1, $2, 4)`, [mv.id, probe.id]);
    await db.query(`INSERT INTO warehouse_region_vendors (region_id, wl_vendor) VALUES (1, 'Cambium') ON CONFLICT (region_id) DO UPDATE SET wl_vendor = 'Cambium'`);
    const pre = await viewer.api.call("get", `/warehouse/rma/prefill?item_id=${probe.id}`);
    expect(pre.status).toBe(200);
    expect(pre.body.supplier).toBeNull();
    expect(pre.body.order_supplier).toBe(sup.name);
    expect(pre.body.order_supplier_party_id).toBe(sup.id);
    expect(pre.body.region_vendor).toBe("Cambium");
  });

  it("wh_order_supplier (1593) refuses a call with no actor and a caller without the warehouse view right, and hides the order of a region the caller cannot read", async () => {
    const orderSite = await makeSite(db, 2, { prefix: "FQ" });
    const sup = (await db.query(`INSERT INTO external_parties (name, type) VALUES ('Door Supplier ' || gen_random_uuid()::text, 'supplier') RETURNING id::text AS id, name`)).rows[0];
    const order = (await db.query(
      `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, levels_required, data, custom, created_by, level_opened_at, external_party_id, state, is_current)
       VALUES (gen_random_uuid(), 'procurement', 'po', $1, 2, 1, '{}'::jsonb, '{}'::jsonb, $2, now(), $3, 'approved', true) RETURNING entity_id::text AS entity_id`,
      [orderSite.id, admin.user.id, sup.id])).rows[0];
    await expect(db.query(`SELECT * FROM wh_order_supplier($1::uuid)`, [order.entity_id])).rejects.toThrow(/no signed-in actor/);
    const noRight = await actor(app, db, { level: "view", grants: G("quality", "view"), regions: [2], modules: null });
    await db.query("BEGIN");
    try {
      await beginAs(db, noRight.user.id);
      await expect(db.query(`SELECT * FROM wh_order_supplier($1::uuid)`, [order.entity_id])).rejects.toThrow(/action_forbidden|You need view/);
    } finally {
      await db.query("ROLLBACK");
    }
    await db.query("BEGIN");
    try {
      await beginAs(db, viewer.user.id);
      expect((await db.query(`SELECT * FROM wh_order_supplier($1::uuid)`, [order.entity_id])).rowCount).toBe(0);
    } finally {
      await db.query("ROLLBACK");
    }
  });

  it("refuses an unknown or other-site task or snag on a new document (unknown_task, task_other_site, unknown_snag, snag_other_site)", async () => {
    const site = await makeSite(db, 1, { prefix: "FT" });
    const other = await makeSite(db, 1, { prefix: "FU" });
    const td = await taskDef(db, "A2");
    const task = (await db.query(`INSERT INTO task_instances (site_id, region_id, task_def_id, updated_at) VALUES ($1, 1, $2, now()) RETURNING id::text AS id`, [other.id, td.id])).rows[0];
    const st = (await db.query(`SELECT id FROM snag_types LIMIT 1`)).rows[0];
    const snag = (await db.query(
      `INSERT INTO snags (site_id, region_id, snag_type_id, scope, description, status, raised_by) VALUES ($1, 1, $2, 'CW', 'Field note probe snag', 'open', $3) RETURNING id::text AS id`,
      [other.id, st.id, admin.user.id])).rows[0];
    const base = { record_type: "te_dn", site_id: site.id, doc_date: "2026-12-01", lines: [{ item_id: itemId, qty: 1 }] };
    const unknownTask = await admin.api.call("post", "/warehouse/movements", { ...base, task_id: randomUUID() });
    expect(unknownTask.status).toBe(422);
    expect(unknownTask.body.errors[0].code).toBe("unknown_task");
    const otherTask = await admin.api.call("post", "/warehouse/movements", { ...base, task_id: task.id });
    expect(otherTask.status).toBe(422);
    expect(otherTask.body.errors[0].code).toBe("task_other_site");
    const unknownSnag = await admin.api.call("post", "/warehouse/movements", { ...base, snag_id: randomUUID() });
    expect(unknownSnag.status).toBe(422);
    expect(unknownSnag.body.errors[0].code).toBe("unknown_snag");
    const otherSnag = await admin.api.call("post", "/warehouse/movements", { ...base, snag_id: snag.id });
    expect(otherSnag.status).toBe(422);
    expect(otherSnag.body.errors[0].code).toBe("snag_other_site");
  });
});
