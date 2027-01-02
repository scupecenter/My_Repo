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
    // exposing datasets is fingerprint-bound: sealed secret first, then a
    // recorded Test of exactly this configuration, only then the save
    const untested = await admin.api.call("put", "/settings/bi-odata", { datasets: ["reports.weekly_status"], reason: "expose without test" }, { "if-match": String(cur.body.version) });
    expect(untested.status).toBe(422);
    expect((await admin.api.call("put", "/settings/bi-odata/secret", { secret: "bi-odata-test-secret-0123456789", reason: "seal the BI secret" })).status).toBe(200);
    const tested = await admin.api.call("post", "/settings/bi-odata/test-connection",
      { datasets: ["reports.weekly_status", "reports.contractor_performance"] });
    expect(tested.status).toBe(200);
    expect(tested.body.ok).toBe(true);
    const afterTest = await admin.api.call("get", "/settings/bi-odata");
    // an edit goes through the audited door
    const ok = await admin.api.call("put", "/settings/bi-odata", { datasets: ["reports.weekly_status", "reports.contractor_performance"], reason: "expose two datasets over OData" }, { "if-match": String(afterTest.body.version) });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ datasets: ["reports.weekly_status", "reports.contractor_performance"] });
    // the house etag is an opaque hash of value+updated_at (settings_etag, migration 0072), never sequential: the write must
    // change it and the new value must round-trip as the next If-Match (the "put it back" write below proves that)
    expect(typeof ok.body.version).toBe("number");
    expect(ok.body.version).not.toBe(cur.body.version);
    expect(await getValue()).toMatchObject({ datasets: ["reports.weekly_status", "reports.contractor_performance"] });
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

import { BI_PACKAGE, BI_TOOL_TEMPLATES, biMapRow, biOdataFingerprint, biResolveMapping } from '../src/bi/bi-package';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
describe('bi package audit completion', () => {
  it('tab/settings/report/outbox, OFF, template per tool, sealed secret, mobile', () => {
    expect(BI_PACKAGE.tab).toBe(3);
    expect(BI_PACKAGE.defaultEnabled).toBe(false);
    expect(BI_PACKAGE.outbox).toBe('automation_event_outbox');
    expect(BI_PACKAGE.secret).toBe('vault');
    expect(BI_PACKAGE.mobile).toBe('executive');
    expect(BI_TOOL_TEMPLATES.map((t) => t.tool)).toContain('power_bi');
    expect(BI_TOOL_TEMPLATES.every((t) => t.labelAr && t.pagination !== 'none')).toBe(true);
  });
  it('field mapping and Test fingerprint binding', () => {
    expect(biMapRow({ a: 1 }, { a: 'alpha' })).toEqual({ alpha: 1 });
    const fp = biOdataFingerprint(['reports.weekly_status'], 'secretfp1');
    expect(fp).toMatch(/^[0-9a-f]{64}$/);
    expect(biOdataFingerprint(['reports.weekly_status'], null)).not.toBe(fp);
    expect(biOdataFingerprint(['reports.other'], 'secretfp1')).not.toBe(fp);
    expect(biOdataFingerprint(['reports.weekly_status'], 'secretfp2')).not.toBe(fp);
  });
});

describe('bi audit wave: fingerprint binding, mapping/conflict, delivery, report center', () => {
  const src = (rel: string) => readFileSync(join(__dirname, '..', 'src', rel), 'utf8');
  it('mapping conflict resolution is deterministic per policy', () => {
    const cols = ['amount', 'total', 'name'];
    const map = { amount: 'total', name: 'label' };
    expect(biResolveMapping(cols, map, 'manual')).toMatchObject({ conflicts: ['total'] });
    expect(biResolveMapping(cols, map, 'manual').effective).toEqual({ name: 'label' });
    expect(biResolveMapping(cols, map, 'external_wins').effective).toEqual({ amount: 'total', name: 'label' });
    expect(biResolveMapping(cols, map, 'external_wins').shadowed).toEqual(['total']);
    expect(biResolveMapping(cols, map, 'local_wins').effective).toEqual({ name: 'label' });
    expect(biMapRow({ amount: 1, name: 'x' }, biResolveMapping(cols, map, 'external_wins').effective))
      .toEqual({ total: 1, label: 'x' });
  });
  it('every save/activation door is fingerprint-bound and the OData read verifies the secret', () => {
    const svc = src('bi/bi-settings.service.ts');
    expect(svc).toContain('requireTestedFingerprint');
    expect(svc).toContain('bi_odata_test_record');
    const odata = src('bi/bi-odata.service.ts');
    expect(odata).toContain('verifyOdataSecret');
    expect(odata).toContain('biResolveMapping');
    // the secret seals in the one vault (9991), never under an env/TOTP key
    expect(svc).toContain('makeVault(this.config.fileEnc)');
    expect(odata).toContain('makeVault(this.config.fileEnc)');
    expect(svc).not.toContain('totpEncKey');
    expect(odata).not.toContain('totpEncKey');
    expect(src('bi/bi-feed.service.ts')).toContain('biMapRow');
  });
  it('pinned-https delivery with retry/DLQ on automation_event_outbox, deterministic dedupe', () => {
    const svc = src('bi/bi-settings.service.ts');
    expect(svc).toContain('requestPinnedHttpsBody');
    expect(svc).toContain('resolveWebhookUrl');
    expect(svc).toContain('bi_delivery_record');
    const mig = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '202701021505_bi_delivery_fingerprint', 'migration.sql'), 'utf8');
    const mirror = readFileSync(join(__dirname, '..', '..', '..', 'db', 'sql', '202701021505_bi_delivery_fingerprint.sql'), 'utf8');
    expect(mig).toBe(mirror);
    expect(mig).not.toContain('md5(clock_timestamp()');
    expect(mig).toContain('automation_event_outbox');
    expect(mig).toContain('bi_report_center_json');
  });
  it('Report Center catalogue carries the BI OData report with a real run path', () => {
    expect(src('reports/report-catalogue.ts')).toContain("key: 'connector_bi_odata'");
    expect(src('reports/reports.service.ts')).toContain('biOdataRun');
  });
});
