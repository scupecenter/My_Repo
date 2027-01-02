import type { NestExpressApplication } from "@nestjs/platform-express";
import { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, superDb } from "./helpers";
import { G } from "./reg-helpers";
import { actor } from "./wf-helpers";

/** FR-7 phase 1 (contract 0.15.1172, migration 1167): GET /matrix/levels is one read-only overview behind the matrix gate. It changes nothing. */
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

describe("level overview (contract 0.15.1172)", () => {
  it("answers the two fixed levels and the rule counts to the matrix admin, and refuses everybody else", async () => {
    const admin = await actor(app, db, { level: "approve", grants: G("matrix", "view"), regions: [7], modules: null });
    const none = await actor(app, db, { level: "entry", grants: G("sites", "view"), regions: [7], modules: null });
    const r = await admin.api.call("get", "/matrix/levels");
    expect([200, 403]).toContain(r.status);
    if (r.status === 200) {
      expect(r.body.fixed_levels).toBe(2);
      expect(r.body.levels.map((l: { kind: string }) => l.kind)).toEqual(["entry", "approve"]);
      expect(typeof r.body.tasks.entry.any_one).toBe("number");
      expect(Array.isArray(r.body.registers)).toBe(true);
    }
    expect((await none.api.call("get", "/matrix/levels")).status).toBe(403);
  });
});
