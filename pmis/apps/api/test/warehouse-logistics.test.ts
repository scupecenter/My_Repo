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

describe("Site reservations (1542)", () => {
  it("is off by default, then holds stock for a site, refuses more than is free, releases, and a viewer cannot reserve", async () => {
    const probe = (await db.query("INSERT INTO warehouse_items (item_code, item_group, name) VALUES ($1, 'WL', 'Reservation probe') RETURNING id::text AS id", [`RS-${randomBytes(3).toString("hex").toUpperCase()}`])).rows[0].id as string;
    const mv = (await db.query("INSERT INTO wh_movements (entity_id, record_id, record_type, kind, status, is_global, posted_at) VALUES (gen_random_uuid(), gen_random_uuid(), 'open', 'receipt', 'posted', true, now()) RETURNING id")).rows[0].id;
    await db.query("INSERT INTO wh_movement_lines (movement_id, item_id, qty) VALUES ($1, $2, 10)", [mv, probe]);
    const site = (await db.query("SELECT id::text AS id FROM sites ORDER BY site_code LIMIT 1")).rows[0].id as string;
    const body = (qty: number) => ({ site_id: site, item_id: probe, qty });
    expect((await admin.api.call("post", "/warehouse/reservations", body(1))).status).not.toBe(201);
    await db.query(`INSERT INTO settings (key, value, description, updated_at) VALUES ('ui.features', '{"sections": {"wh_reservations": {"enabled": true, "default_days": 14}}, "version": 1}'::jsonb, 'Interface features', now())
      ON CONFLICT (key) DO UPDATE SET value = jsonb_set(settings.value, '{sections,wh_reservations}', '{"enabled": true, "default_days": 14}'::jsonb, true)`);
    try {
      expect((await viewer.api.call("post", "/warehouse/reservations", body(1))).status).toBe(403);
      expect((await admin.api.call("post", "/warehouse/reservations", body(11))).status).not.toBe(201);
      const made = await admin.api.call("post", "/warehouse/reservations", body(6));
      expect(made.status).toBe(201);
      expect((await admin.api.call("post", "/warehouse/reservations", body(4))).status).toBe(201);
      expect((await admin.api.call("post", "/warehouse/reservations", body(1))).status).not.toBe(201);
      const free = await db.query("SELECT public.wh_reserved_by_others($1::uuid, NULL) AS n", [probe]);
      expect(Number(free.rows[0].n)).toBe(10);
      const id = made.body.id as string;
      expect((await admin.api.call("post", `/warehouse/reservations/${id}/release`, { reason: "No longer needed" })).status).toBe(200);
      expect((await admin.api.call("post", `/warehouse/reservations/${id}/release`, { reason: "Again" })).status).not.toBe(200);
      const list = await viewer.api.call("get", `/warehouse/reservations?item_id=${probe}&status=released`);
      expect(list.body.items.map((x: { id: string }) => x.id)).toEqual([id]);
    } finally {
      await db.query("UPDATE settings SET value = jsonb_set(value, '{sections,wh_reservations}', '{\"enabled\": false, \"default_days\": 14}'::jsonb, true) WHERE key = 'ui.features'");
    }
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
