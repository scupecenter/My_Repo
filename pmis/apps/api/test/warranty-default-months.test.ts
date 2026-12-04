import type { NestExpressApplication } from "@nestjs/platform-express";
import { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, superDb } from "./helpers";
import { makeSite, plainAdmin } from "./wf-helpers";

/**
 * GR-4 (contract 0.15.1366, migration 1366): the default warranty months by contractor and scope. Admin-only write with reason, If-Match and audit; the lookup follows the order
 * contractor + scope, scope only, contractor only, nothing. The table is put back empty at the end so no other suite sees it.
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

const codesOf = (body: { errors?: { code: string; path?: string }[] }): string[] => (body.errors ?? []).map((e) => `${e.path}:${e.code}`).sort();

describe("GR-4 default warranty months (contract 0.15.1366)", () => {
  it("is empty by default, validates, versions, audits, and the lookup follows the precedence", async () => {
    const admin = await plainAdmin(app, db);
    const site = await makeSite(db);
    await db.query(`UPDATE sites SET scope_grid_power = 'yes', scope_optical_fiber = 'na', scope_tower_erection = 'na', scope_site_adaption = 'na', scope_te_full = 'na', scope_te_ip_router_only = 'na' WHERE id = $1`, [site.id]);
    const c1 = "00000000-0000-4000-8000-0000000000a1";
    const c2 = "00000000-0000-4000-8000-0000000000a2";

    const cur = await admin.api.call("get", "/settings/warranty-default-months");
    expect(cur.status).toBe(200);
    expect(cur.body.rows).toEqual([]);
    const etag = String(cur.headers.etag);
    const put = (rows: unknown, reason = "GR-4 test", tag = etag) => admin.api.call("put", "/settings/warranty-default-months", { reason, rows }, { "If-Match": tag });

    // refused by the contract layer: months out of range
    expect((await put([{ contractor: c1, scope: null, months: 0 }])).status).toBe(422);
    expect((await put([{ contractor: c1, scope: null, months: 241 }])).status).toBe(422);
    // refused by the database: an empty row, an unknown scope, a repeated pair
    const bad = await put([
      { contractor: null, scope: null, months: 12 },
      { contractor: null, scope: "no_such_flag", months: 12 },
      { contractor: c2, scope: null, months: 12 },
      { contractor: c2, scope: null, months: 18 },
    ]);
    expect(bad.status).toBe(422);
    expect(codesOf(bad.body)).toEqual(expect.arrayContaining(["/rows/0:invalid", "/rows/1/scope:unknown_scope", "/rows/3:duplicate"]));
    expect((await put([{ contractor: c1, scope: null, months: 12 }], "")).status).toBe(422);
    expect((await put([{ contractor: c1, scope: null, months: 12 }], "Stale", "\"999999\"")).status).toBe(412);

    // saved, versioned, audited
    const ok = await put([
      { contractor: c1, scope: null, months: 36 },
      { contractor: null, scope: "grid_power", months: 24 },
      { contractor: c1, scope: "grid_power", months: 60 },
    ]);
    expect(ok.status).toBe(200);
    expect(ok.body.rows).toHaveLength(3);
    expect(ok.body.version).toBeGreaterThan(0);
    const audit = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'warranty_default_months_update'`);
    expect(audit.rows[0].n).toBeGreaterThanOrEqual(1);

    // precedence: contractor + scope, scope only, contractor only, nothing
    const look = async (contractor?: string) => (await admin.api.call("get", `/warranty-dlp/default-months?site_id=${site.id}${contractor ? `&contractor=${contractor}` : ""}`)).body;
    expect(await look(c1)).toEqual({ months: 60, source: "contractor_scope" });
    expect(await look(c2)).toEqual({ months: 24, source: "scope" });
    expect(await look()).toEqual({ months: 24, source: "scope" });
    // a site outside that scope falls back to the contractor-only row, then to nothing
    await db.query(`UPDATE sites SET scope_grid_power = 'na' WHERE id = $1`, [site.id]);
    expect(await look(c1)).toEqual({ months: 36, source: "contractor" });
    expect(await look(c2)).toEqual({ months: null, source: null });

    // put back empty
    const back = await put([], "GR-4 test cleanup", String(ok.headers.etag));
    expect(back.status).toBe(200);
    expect(back.body.rows).toEqual([]);
  });
});
