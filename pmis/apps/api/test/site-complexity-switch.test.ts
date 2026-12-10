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

    // 9371: the bounds default to 0.25 and 4, are range-checked, saved with the same guards and read by the build
    expect(on.body).toMatchObject({ min_coefficient: 0.25, max_coefficient: 4 });
    const e2 = on.headers.etag as string;
    expect((await admin.api.call("put", url, { enabled: true, min_coefficient: 2, reason: "Min above one" }, { "If-Match": e2 })).status).toBe(422);
    expect((await admin.api.call("put", url, { enabled: true, max_coefficient: 0.5, reason: "Max below one" }, { "If-Match": e2 })).status).toBe(422);
    expect((await admin.api.call("put", url, { enabled: true, max_coefficient: 25, reason: "Max above twenty" }, { "If-Match": e2 })).status).toBe(422);
    expect((await g.entry.api.call("put", url, { enabled: true, max_coefficient: 3, reason: "No admin rights" }, { "If-Match": e2 })).status).toBe(403);
    const cl = await admin.api.call("put", url, { enabled: true, min_coefficient: 0.5, max_coefficient: 3, reason: "Narrow the spread" }, { "If-Match": e2 });
    expect(cl.status, JSON.stringify(cl.body)).toBe(200);
    expect(cl.body).toMatchObject({ enabled: true, min_coefficient: 0.5, max_coefficient: 3 });
    expect((await db.query(`SELECT dash_complexity_min() AS lo, dash_complexity_max() AS hi`)).rows[0]).toMatchObject({ lo: "0.5", hi: "3" });
    const a2 = await db.query(`SELECT before, after FROM audit_log WHERE action = 'dash_site_complexity_weighting_update' ORDER BY id DESC LIMIT 1`);
    expect(a2.rows[0].before).toMatchObject({ min_coefficient: 0.25, max_coefficient: 4 });
    expect(a2.rows[0].after).toMatchObject({ min_coefficient: 0.5, max_coefficient: 3 });
    // a save that leaves a bound out keeps it
    const keep = await admin.api.call("put", url, { enabled: true, max_coefficient: 5, reason: "Raise the top only" }, { "If-Match": cl.headers.etag as string });
    expect(keep.body).toMatchObject({ min_coefficient: 0.5, max_coefficient: 5 });
    // the build functions read the bounds, not the literals
    const fn = await db.query(`SELECT pg_get_functiondef('public.dash_build_items(date, uuid, boolean)'::regprocedure) AS a, pg_get_functiondef('public.dash_build_items_snap(date, uuid)'::regprocedure) AS b`);
    for (const d of [fn.rows[0].a, fn.rows[0].b]) { expect(d).toContain("dash_complexity_min()"); expect(d).not.toContain("least(4::numeric"); }

    // leave no trace for the other suites
    await db.query(`DELETE FROM settings WHERE key IN ('dashboard.site_complexity_weighting', 'dashboard.site_complexity_clamp')`);
    const again = await admin.api.call("get", url);
    expect(again.body).toMatchObject({ enabled: true, version: 0 });
  });
});
