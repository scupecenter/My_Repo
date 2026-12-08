import type { NestExpressApplication } from "@nestjs/platform-express";
import { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { q } from "./calc-helpers";
import { startApp, superDb } from "./helpers";
import { team, type Team } from "./reg-helpers";
import { plainAdmin } from "./wf-helpers";

/**
 * Invitation link lifetime (contract 0.15.5155, migration 5155): GET and PUT /settings/invitation-expiry. Reads and writes need admin.settings (view or edit),
 * the write needs a reason and If-Match and is audited. The database checks the range 1 to 720 again, and inv_hours() (which sets the end time of a new
 * invitation) follows the saved value. Uses its own database (TEST_DB_NAME=invitation_expiry_test, set by the run command).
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

const codesOf = (body: { errors?: { code: string; path?: string }[] }): string[] =>
  (body.errors ?? []).map((e) => `${e.path}:${e.code}`).sort();

describe("invitation link lifetime (contract 0.15.5155)", () => {
  it("reads the default 72, admin-only, range and shape rules, audit, and inv_hours() follows the setting", async () => {
    const admin = await plainAdmin(app, db);
    const g: Team = await team(app, db, "gecol", "gecol", 7);
    const cur = await admin.api.call("get", "/settings/invitation-expiry");
    expect(cur.status).toBe(200);
    expect(cur.body.hours).toBe(72);
    expect(cur.body.version).toBe(0);
    const etag = cur.headers.etag as string;
    const put = (b: object, h: Record<string, string> = { "If-Match": etag }) =>
      admin.api.call("put", "/settings/invitation-expiry", b, h);
    const ok = { hours: 24, reason: "Owner shortened the invitation window" };

    // a non-admin can neither read nor write
    expect((await g.entry.api.call("get", "/settings/invitation-expiry")).status).toBe(403);
    expect((await g.entry.api.call("put", "/settings/invitation-expiry", ok, { "If-Match": etag })).status).toBe(403);
    // If-Match is required and checked
    expect((await admin.api.call("put", "/settings/invitation-expiry", ok)).status).toBe(428);
    expect((await put(ok, { "If-Match": '"999"' })).status).toBe(412);
    // range, type, extra key and reason
    const bad = await put({ hours: 0, reason: "Range test" });
    expect(bad.status).toBe(422);
    expect((await put({ hours: 721, reason: "Range test" })).status).toBe(422);
    expect((await put({ hours: -5, reason: "Range test" })).status).toBe(422);
    expect((await put({ hours: 1.5, reason: "Range test" })).status).toBe(422);
    expect((await put({ hours: "24", reason: "Range test" })).status).toBe(422);
    expect((await put({ hours: 24, reason: "Extra key", days: 3 })).status).toBe(422);
    expect((await put({ hours: 24, reason: "" })).status).toBe(422);
    expect(codesOf(bad.body).length).toBeGreaterThan(0);
    // nothing was stored by the refused calls
    const none = await q(db, `SELECT 1 FROM audit_log WHERE action = 'invitation_expiry_update'`);
    expect(none.length).toBe(0);

    try {
      const saved = await put(ok);
      expect(saved.status).toBe(200);
      expect(saved.body.hours).toBe(24);
      expect(saved.body.version).toBeGreaterThan(0);
      const again = await admin.api.call("get", "/settings/invitation-expiry");
      expect(again.body.hours).toBe(24);
      // the invitation code reads the same setting
      const h = await q<{ h: number }>(db, `SELECT public.inv_hours() AS h`);
      expect(h[0]!.h).toBe(24);
      const au = await q(db, `SELECT 1 FROM audit_log WHERE action = 'invitation_expiry_update' AND entity_id = 'invitations.expiry_hours'`);
      expect(au.length).toBeGreaterThan(0);
      // the saved edge values are accepted
      const lo = await admin.api.call("put", "/settings/invitation-expiry", { hours: 1, reason: "Lower edge" }, { "If-Match": saved.headers.etag as string });
      expect(lo.status).toBe(200);
      const hi = await admin.api.call("put", "/settings/invitation-expiry", { hours: 720, reason: "Upper edge" }, { "If-Match": lo.headers.etag as string });
      expect(hi.status).toBe(200);
      expect((await q<{ h: number }>(db, `SELECT public.inv_hours() AS h`))[0]!.h).toBe(720);
    } finally {
      const now = await admin.api.call("get", "/settings/invitation-expiry");
      await admin.api.call("put", "/settings/invitation-expiry", { hours: 72, reason: "test reset to the default" }, { "If-Match": now.headers.etag as string });
    }
  });

  it('the invitation_expiry_json door refuses a session with no signed-in actor', async () => {
    const bare = await superDb();
    try {
      for (const call of ['invitation_expiry_json()']) {
        await expect(bare.query(`SELECT ${call}`), call).rejects.toThrow(/no signed-in actor/);
      }
    } finally {
      await bare.end();
    }
  });
});
