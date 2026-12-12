import type { NestExpressApplication } from "@nestjs/platform-express";
import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, superDb } from "./helpers";
import { G } from "./reg-helpers";
import { Actor, actor, plainAdmin } from "./wf-helpers";

/** Migration 0851, contract 0.15.851 (N-101): the ISDP gate log (one row per gate pass of a posted site document,
 * warehouse create grant of its region, audited) and the read-only material demand of the plan. */
let app: NestExpressApplication;
let db: PgClient;
let viewer: Actor;
let maker: Actor;
let siteId: string;
let regionId: number;
let postedId: string;
let pendingId: string;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  await plainAdmin(app, db);
  viewer = await actor(app, db, { level: "view", grants: G("warehouse", "view"), regions: [1], modules: null });
  maker = await actor(app, db, { level: "entry", grants: G("warehouse", "view", "create"), regions: [1], modules: null });
  const site = await db.query(
    `INSERT INTO sites (site_code, name, region_id, workflow_version_id, updated_at)
     SELECT 'ZZ-GATE-1', 'gate log test', 1, id, now() FROM workflow_definitions WHERE version = 1 RETURNING id, region_id`,
  );
  siteId = site.rows[0].id;
  regionId = site.rows[0].region_id;
  const mv = await db.query(
    `INSERT INTO wh_movements (entity_id, record_id, record_type, kind, status, site_id, region_id, is_global, doc_no, posted_at)
     VALUES (gen_random_uuid(), gen_random_uuid(), 'te_dn', 'issue', 'posted', $1, $2, false, 'DN-GATE-TEST', now()),
            (gen_random_uuid(), gen_random_uuid(), 'te_dn', 'issue', 'pending', $1, $2, false, NULL, NULL)
     RETURNING id, status`,
    [siteId, regionId],
  );
  postedId = mv.rows.find((r: { status: string }) => r.status === "posted").id;
  pendingId = mv.rows.find((r: { status: string }) => r.status === "pending").id;
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe("Gate log", () => {
  it("logs a pass with the create grant (audited), refuses it without, and validates the movement and the direction", async () => {
    // no create grant: refused by wh_gate_log_add
    expect((await viewer.api.call("post", "/warehouse/gate-log", { movement_id: postedId, direction: "out" })).status).toBe(403);
    // the direction is closed
    const badDir = await maker.api.call("post", "/warehouse/gate-log", { movement_id: postedId, direction: "sideways" });
    expect(badDir.status).toBe(422);
    // only a posted document passes the gate
    const notPosted = await maker.api.call("post", "/warehouse/gate-log", { movement_id: pendingId, direction: "out" });
    expect(notPosted.status).toBe(422);
    // the happy path
    const made = await maker.api.call("post", "/warehouse/gate-log", { movement_id: postedId, direction: "out", vehicle: "TRK-4410", driver: "M. Fitouri", note: "Sealed" });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect(made.body).toMatchObject({ movement_id: postedId, direction: "out", site_id: siteId, region_id: regionId });
    const audit = await db.query("SELECT action, after FROM audit_log WHERE action = 'warehouse_gate_log' ORDER BY id DESC LIMIT 1");
    expect(audit.rows[0]?.after?.movement_id).toBe(postedId);
    expect(audit.rows[0]?.after?.vehicle).toBe("TRK-4410");
    // the list is region-scoped and carries the document beside the pass
    const list = await viewer.api.call("get", `/warehouse/gate-log?site_id=${siteId}`);
    expect(list.status).toBe(200);
    const row = list.body.items.find((x: { id: string }) => x.id === made.body.id);
    expect(row).toMatchObject({ movement_id: postedId, direction: "out", record_type: "te_dn", doc_no: "DN-GATE-TEST", vehicle: "TRK-4410" });
    const badSite = await viewer.api.call("get", "/warehouse/gate-log?site_id=not-a-uuid");
    expect(badSite.status).toBe(422);
  });
});

describe("Demand of the plan", () => {
  it("answers the aggregate shape and validates the window", async () => {
    const res = await viewer.api.call("get", "/warehouse/demand?days=90");
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.days).toBe(90);
    expect(typeof res.body.planned_sites).toBe("number");
    expect(Array.isArray(res.body.items)).toBe(true);
    for (const g of res.body.items) {
      expect(g).toMatchObject({ need_unit: expect.any(String), need_group: expect.any(String), needed: expect.any(Number), short: expect.any(Number), sites: expect.any(Number), pending: expect.any(Boolean) });
    }
    expect((await viewer.api.call("get", "/warehouse/demand?days=0")).status).toBe(422);
    expect((await viewer.api.call("get", "/warehouse/demand?days=366")).status).toBe(422);
  });

  it("reads the lines of a site with a planned task through the batch door (8079; direct call revoked by 8932, P7-12)", async () => {
    // a planned task inside the window puts the site into the demand set, so the batch lines query actually runs
    await db.query(
      `INSERT INTO task_instances (site_id, region_id, task_def_id, state, current_level, levels_required, planned_date, updated_at)
       SELECT $1, $2, id, 'entry'::"TaskState", 1, 2, cal_today() + 7, now() FROM task_definitions ORDER BY id LIMIT 1`,
      [siteId, regionId],
    );
    const res = await viewer.api.call("get", "/warehouse/demand?days=90");
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.planned_sites).toBeGreaterThanOrEqual(1);
    for (const g of res.body.items) {
      expect(g).toMatchObject({ need_unit: expect.any(String), need_group: expect.any(String), needed: expect.any(Number), short: expect.any(Number), sites: expect.any(Number), pending: expect.any(Boolean) });
    }
  });
});
