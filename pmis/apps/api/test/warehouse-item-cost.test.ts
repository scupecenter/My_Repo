import type { NestExpressApplication } from "@nestjs/platform-express";
import { randomBytes } from "node:crypto";
import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, superDb } from "./helpers";
import { Actor, plainAdmin } from "./wf-helpers";

/** Migration 2782 (S19 stage 2c): warehouse_items.unit_cost (0 to 1e12) and cost_currency (an active listed currency; empty = the base currency). */
const U = randomBytes(3).toString("hex").toUpperCase();
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
});
afterAll(async () => {
  await app?.close();
  await db?.end();
});

const create = (suffix: string, extra: Record<string, unknown>) =>
  admin.api.call("post", "/warehouse/items", { code: `COST-${U}-${suffix}`, name_en: `Cost ${suffix}`, uom: "pcs", reason: "Item with a cost", ...extra });

describe("warehouse item unit cost (2782)", () => {
  it("takes, shows, changes and clears the cost and the currency, with an audit row", async () => {
    const c = await create("A", { unit_cost: 12.5, cost_currency: "USD" });
    expect(c.status).toBe(201);
    const id = (c.body as { id: string }).id;
    const got = await admin.api.call("get", `/warehouse/items/${id}`);
    expect(got.body).toMatchObject({ unit_cost: 12.5, cost_currency: "USD" });
    const ver = (got.body as { version: number }).version;
    const ed = await admin.api.call("patch", `/warehouse/items/${id}`, { unit_cost: 13, cost_currency: "EUR", reason: "New price" }, { "If-Match": `"${ver}"` });
    expect(ed.status).toBe(200);
    const audit = await db.query(`SELECT after ->> 'unit_cost' AS c, after ->> 'cost_currency' AS cur FROM audit_log WHERE entity_id = $1 ORDER BY id DESC LIMIT 1`, [id]);
    expect(audit.rows[0]).toMatchObject({ c: "13", cur: "EUR" });
    const got2 = await admin.api.call("get", `/warehouse/items/${id}`);
    const clr = await admin.api.call("patch", `/warehouse/items/${id}`, { unit_cost: null, cost_currency: null, reason: "Cost removed" }, { "If-Match": `"${(got2.body as { version: number }).version}"` });
    expect(clr.status).toBe(200);
    expect((await admin.api.call("get", `/warehouse/items/${id}`)).body).toMatchObject({ unit_cost: null, cost_currency: null });
  });

  it("an item without a cost reads as before, and an empty currency means the base currency (stored as null)", async () => {
    const c = await create("B", {});
    expect(c.status).toBe(201);
    const id = (c.body as { id: string }).id;
    expect((await admin.api.call("get", `/warehouse/items/${id}`)).body).toMatchObject({ unit_cost: null, cost_currency: null });
    const d = await create("C", { unit_cost: 3, cost_currency: "" });
    expect(d.status).toBe(201);
    const row = await db.query(`SELECT unit_cost::float8 AS c, cost_currency FROM warehouse_items WHERE id = $1`, [(d.body as { id: string }).id]);
    expect(row.rows[0]).toEqual({ c: 3, cost_currency: null });
  });

  it("refuses a cost out of range, a negative or non-numeric cost, and a currency that is not an active listed one", async () => {
    expect((await create("D", { unit_cost: -1 })).status).toBe(422);
    expect((await create("E", { unit_cost: 1000000000001 })).status).toBe(422);
    expect((await create("F", { unit_cost: "ten" })).status).toBe(422);
    expect((await create("G", { unit_cost: 1, cost_currency: "XXX" })).status).toBe(422);
    expect((await create("H", { unit_cost: 1, cost_currency: "usd" })).status).toBe(422);
    expect((await create("I", { unit_cost: 0, cost_currency: "LYD" })).status).toBe(201);
    expect((await create("J", { unit_cost: 1000000000000 })).status).toBe(201);
    expect((await db.query(`SELECT 1 FROM warehouse_items WHERE item_code = ANY($1::text[])`, [["D", "E", "F", "G", "H"].map((s) => `COST-${U}-${s}`)])).rowCount).toBe(0);
  });
});
