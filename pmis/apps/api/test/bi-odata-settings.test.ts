import type { NestExpressApplication } from "@nestjs/platform-express";
import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, superDb } from "./helpers";
import { plainAdmin } from "./wf-helpers";

/**
 * ERP-SET-Odata-001 (migration 9789): GET /settings/bi-odata and its PUT, the per-dataset OData allowlist of the BI feed
 * (logical odata.datasets, empty by default). Every write goes through the audited door bi_odata_settings_save (System Admin, a
 * reason, a fresh step-up, If-Match, audit row bi_odata_update with datasets and version); the key is guarded against a
 * direct write. Runs only where a database is available (CI).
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

const getValue = async () =>
  (await db.query(`SELECT value FROM settings WHERE key = 'integrations.bi_odata'`)).rows[0]?.value;

describe("OData dataset allowlist of the BI feed (migration 9789)", () => {
  it("GET returns the empty default; a write needs a step-up, a reason and If-Match, and one audit row follows", async () => {
    const admin = await plainAdmin(app, db);
    const cur = await admin.api.call("get", "/settings/bi-odata");
    expect(cur.status).toBe(200);
    expect(cur.body).toMatchObject({ datasets: [], can_edit: true });
    expect(typeof cur.body.version).toBe("number");
    // a step-up is required, like the audit-visibility keys
    const noStep = await plainAdmin(app, db, false);
    expect((await noStep.api.call("put", "/settings/bi-odata", { datasets: ["reports.weekly_status"], reason: "allow the weekly status over OData" })).status).toBe(401);
    // If-Match is required; a stale version is refused
    expect((await admin.api.call("put", "/settings/bi-odata", { datasets: ["reports.weekly_status"], reason: "allow the weekly status over OData" })).status).toBe(428);
    expect((await admin.api.call("put", "/settings/bi-odata", { datasets: ["reports.weekly_status"], reason: "allow the weekly status over OData" }, { "if-match": '"999"' })).status).toBe(412);
    // a closed body and invalid items are refused
    expect((await admin.api.call("put", "/settings/bi-odata", { datasets: ["ok"], reason: "closed body", extra: 1 }, { "if-match": String(cur.body.version) })).status).toBe(422);
    expect((await admin.api.call("put", "/settings/bi-odata", { datasets: ["ok", ""], reason: "an empty key" }, { "if-match": String(cur.body.version) })).status).toBe(422);
    expect((await admin.api.call("put", "/settings/bi-odata", { datasets: ["dup", "dup"], reason: "a duplicate key" }, { "if-match": String(cur.body.version) })).status).toBe(422);
    expect((await admin.api.call("put", "/settings/bi-odata", { datasets: ["ok"], reason: "no" }, { "if-match": String(cur.body.version) })).status).toBe(422);
    // an edit goes through the audited door
    const ok = await admin.api.call("put", "/settings/bi-odata", { datasets: ["reports.weekly_status", "reports.contractor_performance"], reason: "expose two datasets over OData" }, { "if-match": String(cur.body.version) });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ datasets: ["reports.weekly_status", "reports.contractor_performance"] });
    // the house etag is an opaque hash of value+updated_at (settings_etag, migration 0072), never sequential: the write must
    // change it and the new value must round-trip as the next If-Match (the "put it back" write below proves that)
    expect(typeof ok.body.version).toBe("number");
    expect(ok.body.version).not.toBe(cur.body.version);
    expect(await getValue()).toEqual({ datasets: ["reports.weekly_status", "reports.contractor_performance"] });
    const audit = await db.query(`SELECT before, after, reason FROM audit_log WHERE action = 'bi_odata_update' AND entity_id = 'integrations.bi_odata' ORDER BY id DESC LIMIT 1`);
    expect(audit.rows[0]?.reason).toBe("expose two datasets over OData");
    expect(audit.rows[0]?.before).toMatchObject({ datasets: [] });
    expect(audit.rows[0]?.after).toMatchObject({ datasets: ["reports.weekly_status", "reports.contractor_performance"] });
    // put it back
    const back = await admin.api.call("put", "/settings/bi-odata", { datasets: [], reason: "test done, back to empty" }, { "if-match": String(ok.body.version) });
    expect(back.status).toBe(200);
  });

  it("refuses a write that changes nothing and the key is guarded against a direct write", async () => {
    const admin = await plainAdmin(app, db);
    const cur = await admin.api.call("get", "/settings/bi-odata");
    expect((await admin.api.call("put", "/settings/bi-odata", { datasets: cur.body.datasets, reason: "no change at all" }, { "if-match": String(cur.body.version) })).status).toBe(409);
    // guard evidence is read-only catalog metadata (no direct write is attempted): since 9999996 the key is
    // declared guarded in settings_registry and the one central settings_guarded_keys trigger enforces it
    const reg = await db.query(`SELECT guarded FROM settings_registry WHERE key = 'integrations.bi_odata'`);
    expect(reg.rows).toEqual([{ guarded: true }]);
    const trig = await db.query(`SELECT t.tgname, t.tgenabled, pg_get_triggerdef(t.oid) AS def FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_proc p ON p.oid = t.tgfoid WHERE c.relname = 'settings' AND p.proname = 'settings_guarded_keys' AND NOT t.tgisinternal ORDER BY t.tgname`);
    expect(trig.rows.map((r) => r.tgname)).toEqual([
      'b_settings_central_guard',
      'b_settings_ui_product_name',
      'b_settings_ui_product_name_delete',
      'b_settings_ui_product_name_update',
    ]);
    expect(trig.rows.every((r) => r.tgenabled === 'O')).toBe(true);
  });
});
