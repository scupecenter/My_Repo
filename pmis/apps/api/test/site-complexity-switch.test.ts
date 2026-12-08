import type { NestExpressApplication } from "@nestjs/platform-express";
import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, superDb } from "./helpers";
import { team, type Team } from "./reg-helpers";
import { plainAdmin, type Actor } from "./wf-helpers";

/**
 * 0.15.4682 (DAY1-16, migration 4682): the Settings switch of the 0593 site-complexity weighting
 * (setting dashboard.site_complexity_weighting, default on). Reads need dashboard.view; the write needs admin.settings
 * edit for all regions, a reason, If-Match, and is audited (dash_site_complexity_weighting_update).
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let g: Team;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  g = await team(app, db, "grid_power", "grid_power", 7);
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe("site-complexity weighting switch (contract 0.15.4682)", () => {
  it("defaults on, switches off and on with reason, If-Match and an audit row, admin-only", async () => {
    const url = "/settings/dashboard/site-complexity-weighting";

    const cur = await admin.api.call("get", url);
    expect(cur.status, JSON.stringify(cur.body)).toBe(200);
    expect(cur.body).toMatchObject({ enabled: true, version: 0, updated_at: null, updated_by: null });
    const etag = cur.headers.etag as string;
    expect(etag).toBeTruthy();

    // only admin.settings edit (for all regions) may write
    expect((await g.entry.api.call("put", url, { enabled: false, reason: "No admin rights" }, { "If-Match": etag })).status).toBe(403);
    // If-Match is required; a stale version is refused
    expect((await admin.api.call("put", url, { enabled: false, reason: "No version given" })).status).toBe(428);
    expect((await admin.api.call("put", url, { enabled: false, reason: "Stale version" }, { "If-Match": '"999"' })).status).toBe(412);
    // the reason is required
    expect((await admin.api.call("put", url, { enabled: false }, { "If-Match": etag })).status).toBe(422);

    // switch off
    const off = await admin.api.call("put", url, { enabled: false, reason: "Owner asked for the plain figures" }, { "If-Match": etag });
    expect(off.status, JSON.stringify(off.body)).toBe(200);
    expect(off.body.enabled).toBe(false);
    expect(off.body.version).toBeGreaterThan(0);
    // the calculation setting itself flipped (the readers of 0593 see a bare boolean)
    const s = await db.query(`SELECT value FROM settings WHERE key = 'dashboard.site_complexity_weighting'`);
    expect(s.rows[0].value).toBe(false);
    // one audit row with before, after and the reason
    const a = await db.query(
      `SELECT before, after, reason FROM audit_log WHERE action = 'dash_site_complexity_weighting_update' ORDER BY id DESC LIMIT 1`,
    );
    expect(a.rows[0].before).toMatchObject({ enabled: true });
    expect(a.rows[0].after).toMatchObject({ enabled: false });
    expect(a.rows[0].reason).toBe("Owner asked for the plain figures");

    // the old version is now stale; back on with the new one
    expect((await admin.api.call("put", url, { enabled: true, reason: "Back on" }, { "If-Match": etag })).status).toBe(412);
    const on = await admin.api.call("put", url, { enabled: true, reason: "Back to the weighted figures" }, { "If-Match": off.headers.etag as string });
    expect(on.status, JSON.stringify(on.body)).toBe(200);
    expect(on.body.enabled).toBe(true);
    expect(on.body.updated_by?.display_name ?? "").not.toBe("");

    // leave no trace for the other suites
    await db.query(`DELETE FROM settings WHERE key = 'dashboard.site_complexity_weighting'`);
    const again = await admin.api.call("get", url);
    expect(again.body).toMatchObject({ enabled: true, version: 0 });
  });
});
