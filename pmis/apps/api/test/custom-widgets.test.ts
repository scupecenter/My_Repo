import type { NestExpressApplication } from "@nestjs/platform-express";
import { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, superDb } from "./helpers";
import { team, type Team } from "./reg-helpers";
import { plainAdmin } from "./wf-helpers";

/**
 * Custom metric widgets of the dashboard (contract 0.15.594, migration 0886): the list is an admin.settings setting with a reason, If-Match and an audit
 * row; a widget is a card of the dashboard catalogue; its value is read with the register list engine.
 */
let app: NestExpressApplication;
let db: PgClient;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe("custom metric widgets (contract 0.15.594)", () => {
  it("saves a widget with a reason, shows it in the catalogue, reads its value, and refuses bad input", async () => {
    const admin = await plainAdmin(app, db);
    const g: Team = await team(app, db, "gecol", "gecol", 7);
    const cur = await admin.api.call("get", "/settings/dashboard/custom-widgets");
    expect(cur.status).toBe(200);
    expect(cur.body.items).toEqual([]);
    const etag = cur.headers.etag as string;
    const item = { code: "custom_1", name_en: "Open orders", name_ar: "", register_key: "procurement", measure: "count", chart: "bar" };
    const put = (b: object, h: Record<string, string> = { "If-Match": etag }) => admin.api.call("put", "/settings/dashboard/custom-widgets", b, h);

    expect((await g.entry.api.call("put", "/settings/dashboard/custom-widgets", { items: [item], reason: "Owner asks" }, { "If-Match": etag })).status).toBe(403);
    expect((await admin.api.call("put", "/settings/dashboard/custom-widgets", { items: [item], reason: "Owner asks" })).status).toBe(428);
    expect((await put({ items: [item] })).status).toBe(422); // reason
    expect((await put({ items: [{ ...item, code: "x1" }], reason: "Owner asks" })).status).toBe(422);
    expect((await put({ items: [{ ...item, measure: "avg_days" }], reason: "Owner asks" })).status).toBe(422); // two date fields needed
    expect((await put({ items: [item, item], reason: "Owner asks" })).status).toBe(422); // duplicate code

    const ok = await put({ items: [item], reason: "Owner asks" });
    expect(ok.status).toBe(200);
    expect(ok.body.version).toBe(1);
    expect(ok.body.items).toHaveLength(1);
    expect((await put({ items: [], reason: "Stale write" })).status).toBe(412);

    const cat = await admin.api.call("get", "/settings/dashboard");
    expect((cat.body.catalogue.cards as { code: string; label_en: string }[]).find((c) => c.code === "custom_1")?.label_en).toBe("Open orders");

    // LNK-22 (0.15.4092): the value carries the drilldown - the register list filtered by the widget's own filter, each state row narrowed
    const val = await admin.api.call("get", "/dashboard/custom-widgets/custom_1");
    expect(val.status).toBe(200);
    expect(val.body.href).toBe("/registers/procurement");
    for (const x of val.body.by_state as { state: string; href: string }[]) expect(x.href).toBe(`/registers/procurement?state=${x.state}`);
    const filtered = { ...item, code: "custom_2", filter: { op: "and", items: [{ field: "f:order_status", operator: "is", value: "Open" }] } };
    const cur2 = await admin.api.call("get", "/settings/dashboard/custom-widgets");
    expect((await admin.api.call("put", "/settings/dashboard/custom-widgets", { items: [item, filtered], reason: "A filtered widget" }, { "If-Match": cur2.headers.etag as string })).status).toBe(200);
    const val2 = await admin.api.call("get", "/dashboard/custom-widgets/custom_2");
    expect(val2.status, JSON.stringify(val2.body)).toBe(200);
    expect(val2.body.href).toBe(`/registers/procurement?adv=${encodeURIComponent(JSON.stringify(filtered.filter))}`);
    for (const x of val2.body.by_state as { state: string; href: string }[]) expect(x.href).toBe(`${val2.body.href}&state=${x.state}`);

    const v = await admin.api.call("get", "/dashboard/custom-widgets/custom_1");
    expect(v.status).toBe(200);
    expect(v.body).toMatchObject({ code: "custom_1", measure: "count", unit: "count", available: true });
    expect(v.body.matching).toBeLessThanOrEqual(v.body.total);
    expect((await admin.api.call("get", "/dashboard/custom-widgets/custom_99")).status).toBe(404);

    const audit = await db.query("SELECT count(*)::int AS n FROM audit_log WHERE action = 'custom_widgets_update'");
    expect(audit.rows[0].n).toBeGreaterThanOrEqual(1);
    const back = await admin.api.call("get", "/settings/dashboard/custom-widgets");
    await admin.api.call("put", "/settings/dashboard/custom-widgets", { items: [], reason: "Clean up after test" }, { "If-Match": back.headers.etag as string });
  });
});
