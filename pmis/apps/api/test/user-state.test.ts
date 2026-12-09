import type { NestExpressApplication } from "@nestjs/platform-express";
import { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, superDb } from "./helpers";
import { G } from "./reg-helpers";
import { actor } from "./wf-helpers";

/**
 * One personal state store (contract 0.15.4811, migration 4811, U-13): owner only, deny by default. A caller reads and writes only their own keys through
 * the doors; the table has no write grant for the app role; a stale version answers 412; the key shape, the size and the key count are checked.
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

const person = () => actor(app, db, { level: "entry", grants: G("sites", "view"), regions: [7], modules: null });

describe("personal state store (contract 0.15.4811)", () => {
  it("stores a value per caller with a version, keeps it personal, and resets only the caller's keys", async () => {
    const a = await person();
    const b = await person();
    expect((await a.api.call("get", "/me/state")).body).toEqual({ items: {} });
    const first = await a.api.call("put", "/me/state/nav.favs", { value: ["x"], version: 0 });
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ key: "nav.favs", value: ["x"], version: 1 });
    expect((await a.api.call("put", "/me/state/nav.favs", { value: ["y"], version: 0 })).status).toBe(412);
    expect((await a.api.call("put", "/me/state/nav.favs", { value: ["y"], version: 1 })).body.version).toBe(2);
    expect((await a.api.call("get", "/me/state/nav.favs")).body.value).toEqual(["y"]);
    // another caller sees nothing of it and cannot read the key
    expect((await b.api.call("get", "/me/state")).body).toEqual({ items: {} });
    expect((await b.api.call("get", "/me/state/nav.favs")).status).toBe(404);
    await b.api.call("put", "/me/state/nav.favs", { value: ["b"], version: 0 });
    await a.api.call("put", "/me/state/theme", { value: "dark", version: 0 });
    expect((await a.api.call("post", "/me/state/reset", { prefix: "nav." })).body).toEqual({ prefix: "nav.", removed: 1 });
    expect(Object.keys((await a.api.call("get", "/me/state")).body.items)).toEqual(["theme"]);
    expect((await b.api.call("get", "/me/state/nav.favs")).body.value).toEqual(["b"]);
    expect((await a.api.call("delete", "/me/state/theme")).body).toEqual({ key: "theme", deleted: true });
  });

  it("refuses a bad key, a too large value and an unknown body field", async () => {
    const a = await person();
    expect((await a.api.call("put", "/me/state/Bad Key", { value: 1, version: 0 })).status).toBe(422);
    expect((await a.api.call("put", "/me/state/big", { value: "x".repeat(70000), version: 0 })).status).toBe(422);
    expect((await a.api.call("put", "/me/state/ok", { value: 1, version: 0, extra: 1 })).status).toBe(422);
  });

  it("denies by default: the app role has no write grant on the table, and the doors are not open to PUBLIC", async () => {
    const t = await db.query(
      `SELECT has_table_privilege('pmis_app', 'user_state', 'INSERT') AS i, has_table_privilege('pmis_app', 'user_state', 'UPDATE') AS u,
              has_table_privilege('pmis_app', 'user_state', 'DELETE') AS d, has_table_privilege('pmis_app', 'user_state', 'SELECT') AS s,
              has_function_privilege('public', 'user_state_put(text, jsonb, integer)', 'EXECUTE') AS pub`,
    );
    expect(t.rows[0]).toEqual({ i: false, u: false, d: false, s: true, pub: false });
    const rls = await db.query(`SELECT relrowsecurity AS on, relforcerowsecurity AS forced FROM pg_class WHERE relname = 'user_state'`);
    expect(rls.rows[0]).toEqual({ on: true, forced: true });
  });
});
