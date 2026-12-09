import type { NestExpressApplication } from "@nestjs/platform-express";
import { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, superDb } from "./helpers";
import { G } from "./reg-helpers";
import { actor, makeSite, plainAdmin } from "./wf-helpers";

/**
 * Milestone counts of the weekly snapshots (contract 0.15.9521, migration 9521). The function counts the frozen `ms` of site_snapshots per snapshot date and
 * milestone; a private region keeps the rows of this file apart from the other suites, and the function is called with that region as its scope.
 */
const REGION = 79;
let app: NestExpressApplication;
let db: PgClient;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  await db.query(`INSERT INTO regions (id, code, name_en, name_ar) VALUES ($1, 'MFLW', 'Milestone flow', 'تدفق المراحل') ON CONFLICT (id) DO NOTHING`, [REGION]);
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const flow = async (scope: number[], weeks = 12) => (await db.query("SELECT dash_milestone_flow($1::int[], $2::int) AS r", [scope, weeks])).rows[0].r as {
  weeks: number;
  items: { snapshot_date: string; code: string; seq: number | null; applicable: number; done: number; ready: number; waiting: number }[];
};

async function snap(siteId: string, date: string, ms: Record<string, unknown>, status = "in_progress"): Promise<void> {
  await db.query(
    `INSERT INTO site_snapshots (snapshot_date, site_id, region_id, overall_status, ms, streams, items) VALUES ($1::date, $2, $3, $4, $5::jsonb, '{}'::jsonb, '{}'::jsonb)`,
    [date, siteId, REGION, status, JSON.stringify(ms)],
  );
}

describe("milestone flow (contract 0.15.9521)", () => {
  it("counts applicable, done, ready and waiting per snapshot date and milestone, and leaves out cancelled sites and other regions", async () => {
    const a = await makeSite(db, REGION);
    const b = await makeSite(db, REGION);
    const c = await makeSite(db, REGION);
    const today = (await db.query("SELECT public.cal_today()::text AS d")).rows[0].d as string;
    const old = (await db.query("SELECT (public.cal_today() - 14)::text AS d")).rows[0].d as string;
    const s = (state: string, seq: number, gate = true) => ({ state, seq, gate_open: gate });
    await snap(a.id, old, { MS1: s("open", 1), MS2: s("open", 2, false) });
    await snap(a.id, today, { MS1: s("done", 1), MS2: s("open", 2) });
    await snap(b.id, today, { MS1: s("open", 1, false), MS2: s("na", 2) });
    await snap(c.id, today, { MS1: s("done", 1) }, "cancelled");
    const r = await flow([REGION]);
    const at = (d: string, code: string) => r.items.find((x) => x.snapshot_date === d && x.code === code);
    expect(at(old, "MS1")).toMatchObject({ applicable: 1, done: 0, ready: 1, waiting: 0, seq: 1 });
    expect(at(old, "MS2")).toMatchObject({ applicable: 1, done: 0, ready: 0, waiting: 1 });
    expect(at(today, "MS1")).toMatchObject({ applicable: 2, done: 1, ready: 0, waiting: 1 });
    expect(at(today, "MS2")).toMatchObject({ applicable: 1, done: 0, ready: 1, waiting: 0 });
    expect(r.items.every((x, i, all) => i === 0 || all[i - 1]!.snapshot_date <= x.snapshot_date)).toBe(true);
    expect((await flow([REGION + 1000])).items).toEqual([]);
  });

  it("answers the shape, validates the range and needs dashboard.view", async () => {
    const admin = await plainAdmin(app, db);
    const r = await admin.api.call("get", "/dashboard/milestone-flow");
    expect(r.status).toBe(200);
    expect(r.body.available).toBe(true);
    expect(r.body.weeks).toBe(12);
    expect(Array.isArray(r.body.items)).toBe(true);
    expect((await admin.api.call("get", "/dashboard/milestone-flow?weeks=3")).status).toBe(422);
    expect((await admin.api.call("get", "/dashboard/milestone-flow?weeks=53")).status).toBe(422);
    const none = await actor(app, db, { level: "entry", grants: G("sites", "view"), regions: [7], modules: null });
    expect((await none.api.call("get", "/dashboard/milestone-flow")).status).toBe(403);
  });
});
