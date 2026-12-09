import type { NestExpressApplication } from "@nestjs/platform-express";
import { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, superDb } from "./helpers";
import { team, type Team } from "./reg-helpers";
import { plainAdmin } from "./wf-helpers";

/**
 * Contract 0.15.9526, migration 9526: the MW RSL tolerance of the dashboard. Default 3 dB; read by every signed-in user; written by an admin with a reason,
 * If-Match and a step-up; one audit row per change; the card is in the catalogue but on no tab until an admin adds it.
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

describe("dashboard RSL tolerance (contract 0.15.9526)", () => {
  it("reads the default, validates, versions, audits and lists the card", async () => {
    const admin = await plainAdmin(app, db);
    const g: Team = await team(app, db, "procurement", "procurement", 7);

    const cur = await admin.api.call("get", "/settings/dashboard-rsl-tolerance");
    expect(cur.status).toBe(200);
    expect(Number(cur.body.tolerance_db)).toBe(3);
    expect(cur.body.can_edit).toBe(true);
    const etag = cur.headers.etag as string;

    const other = await g.entry.api.call("get", "/settings/dashboard-rsl-tolerance");
    expect(other.status).toBe(200);
    expect(other.body.can_edit).toBe(false);
    expect(
      (await g.entry.api.call("put", "/settings/dashboard-rsl-tolerance", { tolerance_db: 4, reason: "not allowed" }, { "If-Match": etag })).status,
    ).toBe(403);

    const put = (b: Record<string, unknown>, h: Record<string, string> = { "If-Match": etag }) =>
      admin.api.call("put", "/settings/dashboard-rsl-tolerance", b, h);
    expect((await put({ tolerance_db: 2, reason: "RSL test" }, {})).status).toBe(428);
    expect((await put({ tolerance_db: 2, reason: "RSL test" }, { "If-Match": '"999"' })).status).toBe(412);
    expect((await put({ tolerance_db: 0, reason: "RSL test" })).status).toBe(422);
    expect((await put({ tolerance_db: 21, reason: "RSL test" })).status).toBe(422);
    expect((await put({ tolerance_db: 2.55, reason: "RSL test" })).status).toBe(422);
    expect((await put({ tolerance_db: 2 })).status).toBe(422);
    expect((await put({ tolerance_db: 3, reason: "RSL test" })).status).toBe(409);

    const ok = await put({ tolerance_db: 2.5, reason: "RSL test" });
    expect(ok.status).toBe(200);
    expect(Number(ok.body.tolerance_db)).toBe(2.5);
    expect(ok.body.version).toBeGreaterThan(cur.body.version);
    const audit = await db.query(
      "SELECT count(*)::int AS n FROM audit_log WHERE action = 'dashboard_rsl_tolerance_update'",
    );
    expect(audit.rows[0].n).toBe(1);

    const extras = await admin.api.call("get", "/dashboard/extras");
    expect(extras.status).toBe(200);
    expect(extras.body.rsl_deviation.available).toBe(true);
    expect(Number(extras.body.rsl_deviation.tolerance_db)).toBe(2.5);
    expect(extras.body.rsl_deviation.bins).toHaveLength(9);

    const settings = await admin.api.call("get", "/settings/dashboard");
    const cards = (settings.body.catalogue.cards as { code: string }[]).map((c) => c.code);
    expect(cards).toContain("rsl_tolerance");
    expect(settings.body.tabs.pmo.order).not.toContain("rsl_tolerance");
  });
});
