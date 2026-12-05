import type { NestExpressApplication } from "@nestjs/platform-express";
import { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { q } from "./calc-helpers";
import { grantProfile, startApp, superDb } from "./helpers";
import { team, type Team } from "./reg-helpers";
import { plainAdmin } from "./wf-helpers";

/**
 * ENG-26 (migration 3090): the shared widget and KPI registry. Reads need dashboard.view; the switch is System Admin only, needs a reason and If-Match,
 * is audited and is OFF by default. The registry lists codes and labels only. Uses its own database (TEST_DB_NAME=widget_registry_test, set by the run command).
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

describe("widget registry (migration 3090)", () => {
  it("is off by default, lists every surface, switches for a System Admin only with reason and If-Match, and audits", async () => {
    const admin = await plainAdmin(app, db);
    const g: Team = await team(app, db, "gecol", "gecol", 7);

    const cur = await admin.api.call("get", "/widget-registry");
    expect(cur.status).toBe(200);
    expect(cur.body.enabled).toBe(false);
    const entries = cur.body.entries as { code: string; kind: string; surface: string; register_key?: string | null }[];
    const has = (surface: string, kind: string, code: string) => entries.some((e) => e.surface === surface && e.kind === kind && e.code === code);
    expect(has("dashboard", "card", "headline")).toBe(true);
    expect(has("dashboard", "kpi", "sla_breach")).toBe(true);
    expect(has("dashboard", "tile", "power")).toBe(true);
    expect(entries.find((e) => e.surface === "dashboard" && e.code === "power")?.register_key).toBe("gecol");
    expect(has("data_hub", "hub_widget", "batches")).toBe(true);
    expect(has("finance_hub", "hub_widget", "budget")).toBe(true);
    expect(new Set(entries.map((e) => `${e.surface}/${e.kind}/${e.code}`)).size).toBe(entries.length);
    const etag = cur.headers.etag as string;

    // reading needs the dashboard view grant (spec: GET /widget-registry is dashboard module view): a user without it is refused, with it may read but not switch
    expect((await g.entry.api.call("get", "/widget-registry")).status).toBe(403);
    await grantProfile(db, g.entry.user.id, [["dashboard", "view"]]);
    expect((await g.entry.api.call("get", "/widget-registry")).status).toBe(200);
    expect((await g.entry.api.call("put", "/settings/widget-registry", { enabled: true, reason: "not allowed" }, { "If-Match": etag })).status).toBe(403);

    // If-Match is required, a reason is required, a stale version is refused
    expect((await admin.api.call("put", "/settings/widget-registry", { enabled: true, reason: "turn on" })).status).toBe(428);
    expect((await admin.api.call("put", "/settings/widget-registry", { enabled: true, reason: "x" }, { "If-Match": etag })).status).toBe(422);
    expect((await admin.api.call("put", "/settings/widget-registry", { enabled: true, reason: "turn on" }, { "If-Match": '"99"' })).status).toBe(412);

    const on = await admin.api.call("put", "/settings/widget-registry", { enabled: true, reason: "turn on the registry" }, { "If-Match": etag });
    expect(on.status).toBe(200);
    expect(on.body.enabled).toBe(true);
    expect((await admin.api.call("get", "/widget-registry")).body.enabled).toBe(true);
    const au = await q(db, `SELECT 1 FROM audit_log WHERE action = 'widget_registry_update' AND entity_id = 'dashboard.widget_registry'`);
    expect(au.length).toBe(1);

    // switching to the same state changes nothing
    const same = await admin.api.call("put", "/settings/widget-registry", { enabled: true, reason: "again" }, { "If-Match": on.headers.etag as string });
    expect(same.status).toBe(409);

    // and back off
    const off = await admin.api.call("put", "/settings/widget-registry", { enabled: false, reason: "turn it off" }, { "If-Match": on.headers.etag as string });
    expect(off.status).toBe(200);
    expect(off.body.enabled).toBe(false);
  });
});
