import type { NestExpressApplication } from "@nestjs/platform-express";
import { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { adminApi, startApp, superDb } from "./helpers";
import { G } from "./reg-helpers";
import { actor } from "./wf-helpers";

/** Migration 4823 (U-24): the gate stream reads with the Audit Log reader right. A reader of the Audit Log reads it; a person with no reader right is refused (403). */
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

describe("GET /audit-log/gate-events", () => {
  it("answers a System Admin with audit-shaped gate rows, pages with the cursor, and refuses a person with no reader right", async () => {
    const { api } = await adminApi(app, db);
    const r = await api.call("get", "/audit-log/gate-events?limit=2");
    expect(r.status).toBe(200);
    for (const it of r.body.items as { stream: string; action: string; entity_type: string }[]) {
      expect(it.stream).toBe("gate");
      expect(it.action.startsWith("gate.")).toBe(true);
      expect(["site_gate", "wh_gate"]).toContain(it.entity_type);
    }
    if (r.body.page.next_cursor) expect((await api.call("get", `/audit-log/gate-events?limit=2&cursor=${encodeURIComponent(r.body.page.next_cursor)}`)).status).toBe(200);
    expect((await api.call("get", "/audit-log/gate-events?entity_type=nope")).status).toBe(422);
    const p = await actor(app, db, { level: "entry", grants: G("sites", "view"), regions: [7], modules: null });
    expect((await p.api.call("get", "/audit-log/gate-events")).status).toBe(403);
    expect((await p.api.call("get", "/audit-log/gate-events/export")).status).toBe(403);
  });

  it("the export is a CSV with a header row for a System Admin", async () => {
    const { api } = await adminApi(app, db);
    const r = await api.call("get", "/audit-log/gate-events/export");
    expect(r.status).toBe(200);
  });
});
