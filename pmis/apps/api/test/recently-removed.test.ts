import type { NestExpressApplication } from "@nestjs/platform-express";
import { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, superDb } from "./helpers";
import { team, type Team } from "./reg-helpers";
import { plainAdmin } from "./wf-helpers";

/**
 * Recently removed index switch (WH-29 item A, contract 0.15.1603, migration 1603): the read-only index of retired
 * admin objects is OFF by default; the switch is a guarded admin.settings door (System Admin, reason, If-Match, audit).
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

describe("recently removed switch (contract 0.15.1603)", () => {
  it("is off by default, turns on and off through the guarded door, and audits", async () => {
    const admin = await plainAdmin(app, db);
    const g: Team = await team(app, db, "gecol", "gecol", 7);

    const off = await admin.api.call("get", "/settings/recently-removed");
    expect(off.status).toBe(200);
    expect(off.body).toMatchObject({ enabled: false, version: 0, can_edit: true, items: [] });

    const put = (who: { api: { call: (m: string, p: string, b?: object, h?: Record<string, string>) => Promise<{ status: number; body: Record<string, unknown> }> } }, b: object, h?: Record<string, string>) =>
      who.api.call("put", "/settings/recently-removed", b, h);

    expect((await g.entry.api.call("get", "/settings/recently-removed")).status).toBe(403);
    expect((await put(g.entry, { enabled: true, reason: "Audit asks" }, { "If-Match": '"0"' })).status).toBe(403);
    expect((await put(admin, { enabled: true, reason: "Audit asks" })).status).toBe(428); // If-Match
    expect((await put(admin, { enabled: true }, { "If-Match": '"0"' })).status).toBe(422); // reason
    expect((await put(admin, { on: true, reason: "Audit asks" }, { "If-Match": '"0"' })).status).toBe(422); // closed body

    const on = await put(admin, { enabled: true, reason: "Audit asks" }, { "If-Match": '"0"' });
    expect(on.status).toBe(200);
    expect(on.body).toMatchObject({ enabled: true, version: 1, can_edit: true });

    const listed = await admin.api.call("get", "/settings/recently-removed");
    expect(listed.status).toBe(200);
    expect(listed.body.enabled).toBe(true);
    expect(listed.body.version).toBe(1);
    expect(Array.isArray(listed.body.items)).toBe(true);

    expect((await put(admin, { enabled: false, reason: "Stale write" }, { "If-Match": '"0"' })).status).toBe(412); // stale

    const back = await put(admin, { enabled: false, reason: "Clean up after test" }, { "If-Match": '"1"' });
    expect(back.status).toBe(200);
    expect(back.body).toMatchObject({ enabled: false, version: 2 });

    const audit = await db.query("SELECT count(*)::int AS n FROM audit_log WHERE action = 'recently_removed_update'");
    expect(audit.rows[0].n).toBeGreaterThanOrEqual(2);
  });
});
