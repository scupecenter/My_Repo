import type { NestExpressApplication } from "@nestjs/platform-express";
import { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, superDb } from "./helpers";
import { actor, plainAdmin } from "./wf-helpers";

/**
 * Migration 1391 (contract 0.15.1391): GET /settings/defaults says which saved settings differ from what the system shipped with, read from the audit rows
 * every save already writes. Needs admin.settings view. Uses its own database (TEST_DB_NAME=settings_defaults_test, set by the run command).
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

describe("settings defaults (contract 0.15.1391)", () => {
  it("lists a setting after its first save with the shipped value, and flags it changed or back at its default", async () => {
    const admin = await plainAdmin(app, db);
    const none = await admin.api.call("get", "/settings/defaults");
    expect(none.status).toBe(200);
    expect(Array.isArray(none.body.items)).toBe(true);
    // a setting that was never saved is not listed: use a key nothing else touches (the suite shares one database,
    // so a real setting like dashboard.settings already has audit rows from other files)
    expect((none.body.items as { key: string }[]).some((i) => i.key === "test.never-saved-1391")).toBe(false);

    // two audit rows for one setting, written the way a save writes them: the value before the first is the shipped value
    const ins = (before: object, after: object) =>
      db.query(
        `INSERT INTO audit_log (entity_type, entity_id, action, before, after) VALUES ('setting', 'test.shipped', 'test_update', $1::jsonb, $2::jsonb)`,
        [JSON.stringify(before), JSON.stringify(after)],
      );
    await ins({ a: 1, version: 1 }, { a: 2, version: 2 });
    let r = await admin.api.call("get", "/settings/defaults");
    let it1 = (r.body.items as { key: string; default: unknown; changed: boolean }[]).find((i) => i.key === "test.shipped");
    expect(it1).toEqual({ key: "test.shipped", default: { a: 1 }, changed: true });

    await ins({ a: 2, version: 2 }, { a: 1, version: 3 });
    r = await admin.api.call("get", "/settings/defaults");
    it1 = (r.body.items as { key: string; default: unknown; changed: boolean }[]).find((i) => i.key === "test.shipped");
    expect(it1).toEqual({ key: "test.shipped", default: { a: 1 }, changed: false });
  });

  it("is refused without the Settings screen right", async () => {
    const nobody = await actor(app, db);
    const r = await nobody.api.call("get", "/settings/defaults");
    expect(r.status).toBe(403);
  });
});
