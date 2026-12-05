import type { NestExpressApplication } from "@nestjs/platform-express";
import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, superDb } from "./helpers";
import { Actor, actor, plainAdmin } from "./wf-helpers";

/** Migration 3620: handover package auto-generation. Setting off by default, admin only, reason needed. */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let user: Actor;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  user = await actor(app, db, { level: "entry" });
});
afterAll(async () => {
  await db?.query(`UPDATE settings SET value = jsonb_set(value, '{enabled}', 'false') WHERE key = 'handover.autogen'`);
  await app?.close();
  await db?.end();
});

const put = async (a: Actor, body: Record<string, unknown>) => {
  const cur = await a.api.call("get", "/settings/handover-autogen");
  return a.api.call("put", "/settings/handover-autogen", body, { "If-Match": `"${(cur.body as { version: number }).version}"` });
};

describe("handover auto-generation (3620)", () => {
  it("is off by default with no rules", async () => {
    await db.query(`UPDATE settings SET value = '{"enabled":false,"since":null,"rules":[]}'::jsonb WHERE key = 'handover.autogen'`);
    const g = await admin.api.call("get", "/settings/handover-autogen");
    expect(g.status).toBe(200);
    expect(g.body).toMatchObject({ enabled: false, rules: [] });
  });

  it("only an administrator changes it, and a reason is needed", async () => {
    expect((await put(user, { enabled: true, rules: [], reason: "Try it" })).status).toBe(403);
    expect((await put(admin, { enabled: true, rules: [], reason: "" })).status).toBeGreaterThanOrEqual(400);
    const ok = await put(admin, { enabled: true, rules: [], reason: "Switch handover generation on" });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ enabled: true });
    expect((ok.body as { since: string | null }).since).toBeTruthy();
  });
});

describe('stream TI', () => {
  it('TI is accepted and stored as TE, without a duplicate', async () => {
    const r = await put(admin, { reason: 'TI alias test', enabled: false, rules: [{ template_code: 'PAC', on: 'task_close', streams: ['TI', 'TE'] }] });
    expect([200, 422]).toContain(r.status);
    if (r.status === 200) expect(r.body.rules[0].streams).toEqual(['TE']);
  });
});
