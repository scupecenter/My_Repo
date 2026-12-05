import type { NestExpressApplication } from "@nestjs/platform-express";
import type { Client as PgClient } from "pg";
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, superDb } from "./helpers";
import { plainAdmin } from "./wf-helpers";
import type { Actor } from "./wf-helpers";

/** Migration 4098 (F3 state model): a list has a kind, list by default; a state list is closed; kind is read, saved and audited like the other fields. */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
const U = randomBytes(3).toString("hex").toUpperCase();

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db, true);
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const create = (code: string, extra: Record<string, unknown> = {}) =>
  admin.api.call("post", "/list-catalogues", { code, name_en: `List ${code}`, reason: "F3 suite list", ...extra });

describe("list kind (4098)", () => {
  it("defaults to list, so existing lists do not change", async () => {
    const r = await create(`F3A${U}`);
    expect(r.status).toBe(201);
    expect((r.body as { kind: string }).kind).toBe("list");
  });
  it("creates a state list and reads it back with its kind", async () => {
    const c = `F3B${U}`;
    const r = await create(c, { kind: "state" });
    expect(r.status).toBe(201);
    const got = (await admin.api.call("get", `/list-catalogues/${c}`)).body as { kind: string };
    expect(got.kind).toBe("state");
  });
  it("refuses a state list that accepts other values, and an unknown kind", async () => {
    expect((await create(`F3C${U}`, { kind: "state", allow_other: true })).status).toBe(422);
    expect((await create(`F3D${U}`, { kind: "workflow" })).status).toBe(422);
  });
  it("changes the kind with If-Match and refuses allow_other on a state list", async () => {
    const c = `F3E${U}`;
    const made = (await create(c)).body as { version: number };
    const ok = await admin.api.call("patch", `/list-catalogues/${c}`, { kind: "state", reason: "F3 to state" }, { "If-Match": `"${made.version}"` });
    expect(ok.status).toBe(200);
    expect((ok.body as { kind: string; version: number }).kind).toBe("state");
    const v = (ok.body as { version: number }).version;
    const bad = await admin.api.call("patch", `/list-catalogues/${c}`, { allow_other: true, reason: "F3 open state" }, { "If-Match": `"${v}"` });
    expect(bad.status).toBe(422);
  });
  it("audits the kind change", async () => {
    const c = `F3F${U}`;
    await create(c, { kind: "state" });
    const a = await db.query(`SELECT after ->> 'kind' AS k FROM audit_log WHERE action = 'list_catalogue_create' AND entity_id = $1`, [c]);
    expect(a.rows[0]?.k).toBe("state");
  });
});
