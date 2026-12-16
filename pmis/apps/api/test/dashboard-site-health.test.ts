import type { NestExpressApplication } from "@nestjs/platform-express";
import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { computeSiteHealth } from "../src/dashboard/dashboard-site-health.rules";
import { startApp, superDb } from "./helpers";
import { plainAdmin } from "./wf-helpers";

/** R2-15: the site health score of the chip on the Site page (docs/spec/health-chip.md). */
describe("computeSiteHealth", () => {
  const bands = { green: 85, amber: 70 };
  const base = { tasks_total: 10, tasks_approved: 5, docs_total: 4, docs_approved: 2, snags_total: 2, snags_closed: 1, open_tasks: 5, late_tasks: 1 };

  it("weights the four factors and colours by the bands", () => {
    // tasks 50, documents 50, snags 50, delay 80 -> (50*40 + 50*25 + 50*20 + 80*15) / 100 = 54.5, red
    expect(computeSiteHealth(base, bands)).toEqual({
      score: 54.5,
      band: "red",
      factors: { tasks: 50, documents: 50, snags: 50, delay: 80 },
    });
    const good = computeSiteHealth({ ...base, tasks_approved: 10, docs_approved: 4, snags_closed: 2, open_tasks: 0, late_tasks: 0 }, bands);
    expect(good).toEqual({ score: 100, band: "green", factors: { tasks: 100, documents: 100, snags: 100, delay: 100 } });
  });

  it("re-scales the weights when a factor has no value, and does not score a site that has not started", () => {
    const noDocs = computeSiteHealth({ ...base, docs_total: 0, docs_approved: 0 }, bands);
    expect(noDocs.factors.documents).toBeNull();
    expect(noDocs.score).toBe(56); // (50*40 + 50*20 + 80*15) / 75
    const fresh = computeSiteHealth({ ...base, tasks_approved: 0, open_tasks: 0, late_tasks: 0 }, bands);
    expect(fresh.score).toBeNull();
    expect(fresh.band).toBeNull();
    expect(computeSiteHealth({ ...base, tasks_total: 0, tasks_approved: 0, open_tasks: 0, late_tasks: 0 }, bands).score).toBeNull();
  });
});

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

describe("GET /dashboard/site-health/{site_id}", () => {
  it("answers the score shape for a seeded site and 404 for an unknown one", async () => {
    const admin = await plainAdmin(app, db);
    const seeded = await db.query<{ id: string }>("SELECT id::text AS id FROM sites WHERE is_active ORDER BY site_code LIMIT 1");
    expect(seeded.rows.length).toBe(1);
    const res = await admin.api.call("get", `/dashboard/site-health/${seeded.rows[0]!.id}`);
    expect(res.status).toBe(200);
    expect(res.body.site_id).toBe(seeded.rows[0]!.id);
    expect(res.body.bands.green).toBeGreaterThan(res.body.bands.amber);
    expect(Object.keys(res.body.factors).sort()).toEqual(["delay", "documents", "snags", "tasks"]);
    if (res.body.score === null) expect(res.body.band).toBeNull();
    else expect(["green", "amber", "red"]).toContain(res.body.band);
    const unknown = await admin.api.call("get", "/dashboard/site-health/00000000-0000-4000-8000-00000000ffff");
    expect(unknown.status).toBe(404);
  });
});
