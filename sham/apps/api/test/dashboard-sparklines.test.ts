import type { NestExpressApplication } from "@nestjs/platform-express";
import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, superDb } from "./helpers";
import { plainAdmin } from "./wf-helpers";

/** Item 10 (contract 0.15.804): the series are the latest snapshots, at most 12 per series, oldest first. */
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

describe("GET /dashboard/sparklines", () => {
  it("returns at most 12 ascending points per series and matches the snapshots", async () => {
    const admin = await plainAdmin(app, db);
    const res = await admin.api.call("get", "/dashboard/sparklines");
    expect(res.status).toBe(200);
    expect(res.body.points).toBe(12);
    const series = [...(res.body.project ? [res.body.project] : []), ...res.body.regions.map((r: { points: unknown[] }) => r.points)] as { date: string; actual_pct: number }[][];
    for (const s of series) {
      expect(s.length).toBeLessThanOrEqual(12);
      expect(s.map((p) => p.date)).toEqual([...s.map((p) => p.date)].sort());
    }
    const n = await db.query<{ n: number }>("SELECT count(DISTINCT region_id)::int AS n FROM progress_snapshots WHERE NOT is_global");
    expect(res.body.regions).toHaveLength(n.rows[0]!.n);
  });
});
