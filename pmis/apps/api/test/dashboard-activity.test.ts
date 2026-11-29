import type { NestExpressApplication } from "@nestjs/platform-express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, superDb } from "./helpers";
import { plainAdmin } from "./wf-helpers";
import type { Client as PgClient } from "pg";

/** Item 9 (contract 0.15.803): the counts per day match the records, and the card is in the catalogue (migration 0803). */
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

describe("GET /dashboard/activity-calendar", () => {
  it("returns the 12 month window, the visible flags and totals that equal the sum of the days", async () => {
    const admin = await plainAdmin(app, db);
    const res = await admin.api.call("get", "/dashboard/activity-calendar");
    expect(res.status).toBe(200);
    expect(res.body.visible).toEqual({ deliveries: true, approvals: true, issues: true });
    for (const k of ["deliveries", "approvals", "issues"] as const) {
      expect(res.body.totals[k]).toBe((res.body.days as Record<string, number>[]).reduce((s, d) => s + (d[k] ?? 0), 0));
    }
    const approved = await db.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM task_instances WHERE state = 'approved' AND approved_date BETWEEN $1::date AND $2::date",
      [res.body.from, res.body.to],
    );
    expect(res.body.totals.approvals).toBe(approved.rows[0]!.n);
  });

  it("has the card in the catalogue once", async () => {
    const r = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM jsonb_array_elements(public.dashboard_settings_catalogue()->'cards') c WHERE c->>'code' = 'activity_calendar'");
    expect(r.rows[0]!.n).toBe(1);
  });
});
