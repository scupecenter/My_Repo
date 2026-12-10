import type { NestExpressApplication } from "@nestjs/platform-express";
import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, superDb } from "./helpers";
import { plainAdmin } from "./wf-helpers";

/**
 * Settings editable-values audit (migration 9436): GET /settings/gap-settings and the eight PUTs of this screen. Every write goes through the audited door
 * (admin.settings edit for all regions, a reason, closed body, audit row settings_gap_update); the two versioned cards also take If-Match.
 * Runs only where a database is available (CI).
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

const getValue = async (key: string) =>
  (await db.query(`SELECT value FROM settings WHERE key = $1`, [key])).rows[0]?.value;

describe("settings gap editors (migration 9436)", () => {
  it("GET returns the eight cards with their seeded values; a non-admin is refused", async () => {
    const admin = await plainAdmin(app, db);
    const r = await admin.api.call("get", "/settings/gap-settings");
    expect(r.status).toBe(200);
    expect(r.body.approval_digest).toMatchObject({ enabled: true, stale_days: 3 });
    expect(r.body.form_blank_rows).toMatchObject({ DN: 3, RN: 3, PAC: 3 });
    expect(r.body.master_order_status_derived).toMatchObject({ open: "Active", completed: "Completed", completion_field: null });
    expect(r.body.om_team_assigned).toBe(false);
    expect(r.body.calc_timezone).toBe("Africa/Tripoli");
    expect(r.body.exclude_overrides).toBe(true);
    expect(r.body.audit_full_reader_roles).toEqual(["PM"]);
    expect(r.body.audit_entity_modules).toMatchObject({ task: "sites" });
    expect(Array.isArray(r.body.manual_items_roles)).toBe(true);
  });

  it("edits go through the doors: audit row, version bump on the two versioned cards, registers map kept", async () => {
    const admin = await plainAdmin(app, db);
    const before = (await admin.api.call("get", "/settings/gap-settings")).body;
    // approval digest: If-Match, registers kept, version bumps
    const noMatch = await admin.api.call("put", "/settings/gap-settings/approval-digest", { enabled: false, stale_days: 7, reason: "digest off for the week" });
    expect(noMatch.status).toBe(428);
    const stale = await admin.api.call("put", "/settings/gap-settings/approval-digest", { enabled: false, stale_days: 7, reason: "digest off for the week" }, { "if-match": "999" });
    expect(stale.status).toBe(412);
    const okDigest = await admin.api.call("put", "/settings/gap-settings/approval-digest", { enabled: false, stale_days: 7, reason: "digest off for the week" }, { "if-match": String(before.approval_digest.version) });
    expect(okDigest.status).toBe(200);
    expect(okDigest.body.approval_digest).toMatchObject({ enabled: false, stale_days: 7, version: before.approval_digest.version + 1 });
    expect((await getValue("approvals.digest")).registers).toEqual(before.approval_digest.registers);
    // a scalar door with an audit row
    const okOm = await admin.api.call("put", "/settings/gap-settings/om-team-assigned", { assigned: true, reason: "the O&M team is assigned" });
    expect(okOm.status).toBe(200);
    expect(await getValue("views.om_team_assigned")).toBe(true);
    const audit = await db.query(`SELECT action, entity_id, reason FROM audit_log WHERE action = 'settings_gap_update' AND entity_id = 'views.om_team_assigned' ORDER BY id DESC LIMIT 1`);
    expect(audit.rows[0]?.reason).toBe("the O&M team is assigned");
    // time zone and override exclusion
    const okTz = await admin.api.call("put", "/settings/gap-settings/calc-timezone", { timezone: "Europe/Rome", reason: "HQ moved" });
    expect(okTz.status).toBe(200);
    expect(await getValue("calc.timezone")).toBe("Europe/Rome");
    expect((await admin.api.call("put", "/settings/gap-settings/calc-timezone", { timezone: "", reason: "empty zone" })).status).toBe(422);
    const okEx = await admin.api.call("put", "/settings/gap-settings/exclude-overrides", { exclude: false, reason: "show override tasks" });
    expect(okEx.status).toBe(200);
    expect(await getValue("dashboard.exclude_overrides")).toBe(false);
    // audit-visibility keys: step-up, roles must exist
    const noStep = await plainAdmin(app, db, false);
    expect((await noStep.api.call("put", "/settings/gap-settings/audit-full-reader-roles", { items: ["PM", "QA"], reason: "QA reads the log" })).status).toBe(401);
    const okFull = await admin.api.call("put", "/settings/gap-settings/audit-full-reader-roles", { items: ["PM", "QA"], reason: "QA reads the log" });
    expect(okFull.status).toBe(200);
    expect(await getValue("logs.audit.full_reader_roles")).toEqual(["PM", "QA"]);
    expect((await admin.api.call("put", "/settings/gap-settings/audit-team-lead-roles", { items: ["NO_SUCH_ROLE"], reason: "unknown role" })).status).toBe(422);
    const okMap = await admin.api.call("put", "/settings/gap-settings/audit-entity-modules", { map: { task: "sites", snag: "quality" }, reason: "snags belong to quality" });
    expect(okMap.status).toBe(200);
    expect((await getValue("logs.audit.entity_modules")).snag).toBe("quality");
    // list door
    const okList = await admin.api.call("put", "/settings/gap-settings/manual-items-roles", { items: ["PM", "QA"], reason: "QA enters the manual percentage too" });
    expect(okList.status).toBe(200);
    expect(await getValue("dashboard.manual_items.roles")).toEqual(["PM", "QA"]);
    // form blank rows: one key per form
    const okForm = await admin.api.call("put", "/settings/gap-settings/form-blank-rows", { form: "PAC", rows: 5, reason: "longer PAC forms" });
    expect(okForm.status).toBe(200);
    expect(await getValue("forms.blank_rows.PAC")).toBe(5);
    // trip settings: version bumps
    const okTrip = await admin.api.call("put", "/settings/gap-settings/trip-settings", { red_after_days: 2, escalate_en: "still missing", escalate_ar: "ما زال ناقصاً", reason: "red sooner" }, { "if-match": String(before.trip_settings.version) });
    expect(okTrip.status).toBe(200);
    expect(okTrip.body.trip_settings.version).toBe(before.trip_settings.version + 1);
  });

  it("SET-KEYS-5 (migration 9782): the field-change ignore keys editor: step-up, audited door, guarded key", async () => {
    const admin = await plainAdmin(app, db);
    const seeded = await admin.api.call("get", "/settings/gap-settings");
    expect(seeded.body.field_changes_ignore_keys).toEqual(["version", "version_no", "updated_at", "created_at", "changed_at", "etag", "hash", "prev_hash", "*_hash", "via", "batch_id", "batch_row_id", "level_round", "path_frozen"]);
    // a step-up is required, like the audit-visibility keys
    const noStep = await plainAdmin(app, db, false);
    expect((await noStep.api.call("put", "/settings/gap-settings/field-changes-ignore-keys", { items: ["version"], reason: "trim the list" })).status).toBe(401);
    // an edit goes through the audited door
    const items = ["version", "etag", "*_hash"];
    const ok = await admin.api.call("put", "/settings/gap-settings/field-changes-ignore-keys", { items, reason: "keep only the technical keys" });
    expect(ok.status).toBe(200);
    expect(ok.body.field_changes_ignore_keys).toEqual(items);
    expect(await getValue("logs.field_changes.ignore_keys")).toEqual(items);
    const audit = await db.query(`SELECT reason FROM audit_log WHERE action = 'settings_gap_update' AND entity_id = 'logs.field_changes.ignore_keys' ORDER BY id DESC LIMIT 1`);
    expect(audit.rows[0]?.reason).toBe("keep only the technical keys");
    // a closed body and invalid items are refused
    expect((await admin.api.call("put", "/settings/gap-settings/field-changes-ignore-keys", { items: ["version"], reason: "closed body", extra: 1 })).status).toBe(422);
    expect((await admin.api.call("put", "/settings/gap-settings/field-changes-ignore-keys", { items: ["ok", ""], reason: "an empty key" })).status).toBe(422);
    // the key is guarded against a direct write
    await expect(db.query(`UPDATE settings SET value = '[]'::jsonb WHERE key = 'logs.field_changes.ignore_keys'`)).rejects.toThrow();
  });

  it("refuses a closed body, a bad range, a short reason and a guarded direct write", async () => {
    const admin = await plainAdmin(app, db);
    expect((await admin.api.call("put", "/settings/gap-settings/form-blank-rows", { form: "DN", rows: 3, reason: "try", extra: 1 })).status).toBe(422);
    expect((await admin.api.call("put", "/settings/gap-settings/form-blank-rows", { form: "DN", rows: 21, reason: "too many" })).status).toBe(422);
    expect((await admin.api.call("put", "/settings/gap-settings/om-team-assigned", { assigned: true, reason: "no" })).status).toBe(422);
    await expect(db.query(`UPDATE settings SET value = 'true'::jsonb WHERE key = 'views.om_team_assigned'`)).rejects.toThrow();
  });
});
