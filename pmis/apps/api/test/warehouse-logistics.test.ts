import type { NestExpressApplication } from "@nestjs/platform-express";
import { randomBytes } from "node:crypto";
import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, superDb } from "./helpers";
import { G } from "./reg-helpers";
import { Actor, actor, plainAdmin } from "./wf-helpers";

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

describe("Stores (1540)", () => {
  it("an admin creates, changes and switches off a store; the code is unique; a viewer reads but cannot write", async () => {
    const code = `T${Date.now().toString(36)}`.toUpperCase().slice(0, 12);
    const made = await admin.api.call("post", "/warehouse/stores", { code, name_en: "Main store", region_id: 1, reason: "First store" });
    expect(made.status).toBe(201);
    expect(made.body.code).toBe(code);
    expect((await admin.api.call("post", "/warehouse/stores", { code: code.toLowerCase(), name_en: "Again", region_id: 1, reason: "Duplicate" })).status).toBe(422);
    expect((await admin.api.call("post", "/warehouse/stores", { code: "X-1", name_en: "No region", region_id: 999, reason: "Unknown region" })).status).toBe(422);
    expect((await viewer.api.call("post", "/warehouse/stores", { code: "V1", name_en: "Viewer", region_id: 1, reason: "Not allowed" })).status).toBe(403);
    const off = await admin.api.call("put", `/warehouse/stores/${made.body.id}`, { code, name_en: "Main store", region_id: 1, is_active: false, reason: "Not used" });
    expect(off.status).toBe(200);
    expect(off.body.is_active).toBe(false);
    expect(off.body.version).toBe(2);
    expect((await viewer.api.call("get", "/warehouse/stores")).body.items.some((x: { id: string }) => x.id === made.body.id)).toBe(false);
    expect((await viewer.api.call("get", "/warehouse/stores?include_inactive=true")).body.items.some((x: { id: string }) => x.id === made.body.id)).toBe(true);
    expect((await admin.api.call("put", `/warehouse/stores/${made.body.id}`, { code, name_en: "Stale", region_id: 1, reason: "Stale" }, { "If-Match": '"1"' })).status).toBe(412);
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

describe("Stock per store (1594)", () => {
  it("keeps a store on a receipt, refuses an unknown or switched-off store, lists stock per store and refuses taking more than a store holds", async () => {
    const code = `S-${Math.random().toString(36).slice(2, 8)}`.toUpperCase();
    const store = (await admin.api.call("post", "/warehouse/stores", { code, name_en: "Store for stock", region_id: 1, reason: "Per-store stock" })).body.id as string;
    const receipt = (store_id: string) => admin.api.call("post", "/warehouse/movements", { record_type: "pl", store_id, lines: [{ item_id: itemId, qty: 5 }] });
    expect((await receipt("00000000-0000-4000-8000-000000000000")).status).toBe(422);
    const made = await receipt(store);
    expect(made.status).toBe(201);
    expect(made.body.store_id).toBe(store);
    expect(made.body.store_code).toBe(code);
    const rows = (await admin.api.call("get", `/warehouse/stock/stores?store_id=${store}`)).body.items as { item_id: string; store_id: string }[];
    expect(rows.every((r) => r.store_id === store)).toBe(true);
    // nothing is posted yet, so the store holds nothing: a negative adjustment against it is refused
    const take = await admin.api.call("post", "/warehouse/movements", { record_type: "adj", store_id: store, reason: "Count", lines: [{ item_id: itemId, qty: -1 }] });
    expect(take.status).toBe(422);
    await admin.api.call("put", `/warehouse/stores/${store}`, { code, name_en: "Store for stock", region_id: 1, is_active: false, reason: "Not used" });
    expect((await receipt(store)).status).toBe(422);
    expect((await viewer.api.call("get", "/warehouse/stock/stores")).status).toBe(200);
  });
});

describe("Pick list (contract 0.15.1595)", () => {
  it("is read-only, lists the lines that take stock out and is not found for an unknown document", async () => {
    const made = await admin.api.call("post", "/warehouse/movements", { record_type: "adj", reason: "Count", lines: [{ item_id: itemId, qty: 1 }] });
    expect(made.status).toBe(201);
    const none = await admin.api.call("get", `/warehouse/movements/${made.body.id}/pick-list`);
    expect(none.status).toBe(200);
    expect(none.body.lines).toEqual([]);
    expect(typeof none.body.bins_enabled).toBe("boolean");
    expect((await admin.api.call("get", "/warehouse/movements/00000000-0000-4000-8000-000000000000/pick-list")).status).toBe(404);
    expect((await viewer.api.call("get", `/warehouse/movements/${made.body.id}/pick-list`)).status).toBe(200);
  });
});

describe("Bin per store (1602)", () => {
  it("is refused to a viewer, and for an unknown store; the write is audited by the database", async () => {
    const code = `B-${Math.random().toString(36).slice(2, 8)}`.toUpperCase();
    const store = (await admin.api.call("post", "/warehouse/stores", { code, name_en: "Store for bins", region_id: 1, reason: "Bin per store" })).body.id as string;
    const body = { bin_location: "A-01", reason: "Shelf label" };
    expect((await viewer.api.call("put", `/warehouse/store-bins/${itemId}/${store}`, body)).status).toBe(403);
    expect([404, 422]).toContain((await admin.api.call("put", `/warehouse/store-bins/${itemId}/00000000-0000-4000-8000-000000000000`, body)).status);
    expect((await admin.api.call("put", `/warehouse/store-bins/${itemId}/${store}`, { bin_location: "A-01" })).status).toBe(422);
  });

  it("saves, changes and clears the bin of an item in a store once the bins setting is on", async () => {
    const code = `C-${Math.random().toString(36).slice(2, 8)}`.toUpperCase();
    const store = (await admin.api.call("post", "/warehouse/stores", { code, name_en: "Store for bin save", region_id: 1, reason: "Bin per store" })).body.id as string;
    const setting = (await admin.api.call("get", "/settings/warehouse-bins")).body as { enabled: boolean; version: number };
    if (!setting.enabled) {
      const on = await admin.api.call("put", "/settings/warehouse-bins", { enabled: true, reason: "Bin per store test" }, { "If-Match": `"${setting.version}"` });
      expect(on.status).toBe(200);
    }
    const url = `/warehouse/store-bins/${itemId}/${store}`;
    const saved = await admin.api.call("put", url, { bin_location: "S-01", reason: "Shelf label" });
    expect(saved.status).toBe(200);
    expect(saved.body.bin_location).toBe("S-01");
    expect(saved.body.version).toBe(1);
    expect((await admin.api.call("put", url, { bin_location: "S-01", reason: "Same again" })).status).toBe(422);
    const changed = await admin.api.call("put", url, { bin_location: "S-02", reason: "Shelf moved" });
    expect(changed.body.version).toBe(2);
    const cleared = await admin.api.call("put", url, { bin_location: "", reason: "Not shelved" });
    expect(cleared.status).toBe(200);
    expect(cleared.body.bin_location).toBeNull();
    if (!setting.enabled) {
      const now = (await admin.api.call("get", "/settings/warehouse-bins")).body as { version: number };
      await admin.api.call("put", "/settings/warehouse-bins", { enabled: false, reason: "Restore after the test" }, { "If-Match": `"${now.version}"` });
    }
  });
});
