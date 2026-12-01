import type { NestExpressApplication } from "@nestjs/platform-express";
import { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { q } from "./calc-helpers";
import { startApp, superDb } from "./helpers";
import { team, type Team } from "./reg-helpers";
import { plainAdmin } from "./wf-helpers";

/** R3-4 (contract 0.15.1721, migration 1721): the most cells one table paste may write. Own database like the other settings suites. */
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

describe("R3-4 paste limit (contract 0.15.1721)", () => {
  it("paste limit (contract 0.15.1721, R3-4): reads the default 500, admin-only write, range rule, audit", async () => {
    const admin = await plainAdmin(app, db);
    const g: Team = await team(app, db, "gecol", "gecol", 7);
    const cur = await admin.api.call("get", "/settings/paste-limit");
    expect(cur.status).toBe(200);
    expect(cur.body.max_cells).toBe(500);
    const etag = cur.headers.etag as string;
    const put = (b: object, h: Record<string, string> = { "If-Match": etag }) =>
      admin.api.call("put", "/settings/paste-limit", b, h);
    const ok = { max_cells: 800, reason: "Raised the paste limit" };

    expect((await g.entry.api.call("put", "/settings/paste-limit", ok, { "If-Match": etag })).status).toBe(403);
    expect((await admin.api.call("put", "/settings/paste-limit", ok)).status).toBe(428);
    expect((await put(ok, { "If-Match": '"999"' })).status).toBe(412);
    const bad = await put({ max_cells: 5001, reason: "Range test" });
    expect(bad.status).toBe(422);
    expect(codesOf(bad.body).some((c) => c.startsWith("/max_cells:"))).toBe(true);
    expect((await put({ max_cells: 49, reason: "Range test" })).status).toBe(422);
    expect((await put({ max_cells: 500.5, reason: "Range test" })).status).toBe(422);
    expect((await put({ max_cells: 800, reason: "Extra key", other: 3 })).status).toBe(422);
    expect((await put({ max_cells: 800, reason: "" })).status).toBe(422);

    try {
      const saved = await put(ok);
      expect(saved.status).toBe(200);
      expect(saved.body.max_cells).toBe(800);
      expect(saved.body.version).toBeGreaterThan(0);
      // the job reads the same setting
      const v = await q<{ v: unknown }>(db, `SELECT value AS v FROM settings WHERE key = 'ui.paste_max_cells'`);
      expect(v[0]!.v).toBe(800);
      const au = await q(db, `SELECT 1 FROM audit_log WHERE action = 'paste_limit_update' AND entity_id = 'ui.paste_max_cells'`);
      expect(au.length).toBeGreaterThan(0);
    } finally {
      const now = await admin.api.call("get", "/settings/paste-limit");
      await admin.api.call("put", "/settings/paste-limit", { max_cells: 500, reason: "test reset to the default" }, { "If-Match": now.headers.etag as string });
    }
  });
});
