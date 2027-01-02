import type { NestExpressApplication } from "@nestjs/platform-express";
import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { beginAs, startApp, superDb } from "./helpers";
import { plainAdmin } from "./wf-helpers";

/**
 * Migration 202701021345: the tombstone wiring of 1842 in production. The setting
 * integrations.bi_tombstones (recording on by default, retention_days 0 keeps
 * forever) is changed only through its audited door; a deleted site leaves a
 * pmo_portfolio tombstone; the admin list reads it back; the purge door answers
 * only the signed bi_tombstones job. Runs only where a database is available (CI).
 */
let app: NestExpressApplication;
let db: PgClient;
const CODE = "ZZ-TOMB-1";
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.query("DELETE FROM bi_tombstones WHERE dataset = 'pmo_portfolio' AND row_key IN (SELECT id::text FROM sites WHERE site_code = $1)", [CODE]);
  await db.query("DELETE FROM sites WHERE site_code = $1", [CODE]);
  await db.end();
  await app.close();
});

describe("BI tombstone wiring (migration 202701021345)", () => {
  it("GET returns recording on and retention 0; a write needs step-up, If-Match and a reason, and audits", async () => {
    const admin = await plainAdmin(app, db);
    const cur = await admin.api.call("get", "/settings/bi-tombstones");
    expect(cur.status).toBe(200);
    expect(cur.body).toMatchObject({ enabled: true, retention_days: 0, can_edit: true });
    const noStep = await plainAdmin(app, db, false);
    expect((await noStep.api.call("put", "/settings/bi-tombstones", { enabled: true, retention_days: 30, reason: "purge after a month" })).status).toBe(401);
    expect((await admin.api.call("put", "/settings/bi-tombstones", { enabled: true, retention_days: 30, reason: "purge after a month" })).status).toBe(428);
    expect((await admin.api.call("put", "/settings/bi-tombstones", { enabled: true, retention_days: -1, reason: "negative retention" }, { "if-match": String(cur.body.version) })).status).toBe(422);
    expect((await admin.api.call("put", "/settings/bi-tombstones", { enabled: true, retention_days: 0, reason: "no change at all" }, { "if-match": String(cur.body.version) })).status).toBe(409);
    const ok = await admin.api.call("put", "/settings/bi-tombstones", { enabled: true, retention_days: 30, reason: "purge after a month" }, { "if-match": String(cur.body.version) });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ enabled: true, retention_days: 30 });
    const audit = await db.query(
      "SELECT reason FROM audit_log WHERE action = 'bi_tombstones_update' AND entity_id = 'integrations.bi_tombstones' ORDER BY id DESC LIMIT 1");
    expect(audit.rows[0]?.reason).toBe("purge after a month");
    const reg = await db.query("SELECT guarded FROM settings_registry WHERE key = 'integrations.bi_tombstones'");
    expect(reg.rows).toEqual([{ guarded: true }]);
    const back = await admin.api.call("put", "/settings/bi-tombstones", { enabled: true, retention_days: 0, reason: "test done, keep forever" }, { "if-match": String(ok.body.version) });
    expect(back.status).toBe(200);
  });

  it("a deleted site leaves a pmo_portfolio tombstone the admin list reads back", async () => {
    const admin = await plainAdmin(app, db);
    const ins = await db.query(
      `INSERT INTO sites (site_code, name, region_id, workflow_version_id, updated_at)
       SELECT $1, 'tombstone wiring test', 5, id, now() FROM workflow_definitions WHERE version = 1
       RETURNING id::text AS id`, [CODE]);
    const siteId = ins.rows[0]!.id as string;
    await db.query("DELETE FROM sites WHERE id = $1", [siteId]);
    const rows = await db.query(
      "SELECT dataset, row_key, is_global, region_id FROM bi_tombstones WHERE dataset = 'pmo_portfolio' AND row_key = $1", [siteId]);
    expect(rows.rows).toEqual([{ dataset: "pmo_portfolio", row_key: siteId, is_global: false, region_id: 5 }]);
    const list = await admin.api.call("get", "/settings/bi-tombstones/list?dataset=pmo_portfolio&limit=50&offset=0");
    expect(list.status).toBe(200);
    expect(list.body.items.some((r: { row_key: string }) => r.row_key === siteId)).toBe(true);
    expect(list.body.counts.some((c: { dataset: string }) => c.dataset === "pmo_portfolio")).toBe(true);
    // advisory is absent without ai.view, and never executable when present
    if (list.body.ai_advisory !== null) {
      expect(list.body.ai_advisory.can_execute).toBe(false);
      expect(list.body.ai_advisory.hitl).toBe(true);
    }
    await db.query("DELETE FROM bi_tombstones WHERE dataset = 'pmo_portfolio' AND row_key = $1", [siteId]);
  });

  it("the purge door answers only the signed bi_tombstones job and deletes nothing at retention 0", async () => {
    await expect(db.query("SELECT bi_tombstones_purge()")).rejects.toThrow();
    await db.query("BEGIN");
    try {
      await beginAs(db, null, { jobName: "bi_tombstones" });
      const r = await db.query("SELECT bi_tombstones_purge() AS n");
      expect(r.rows[0]!.n).toBe(0);
    } finally {
      await db.query("ROLLBACK");
    }
    const job = await db.query("SELECT cadence, is_active FROM job_registry WHERE code = 'bi_tombstones'");
    expect(job.rows).toEqual([{ cadence: "daily", is_active: true }]);
  });
});
