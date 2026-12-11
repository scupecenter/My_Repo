import type { NestExpressApplication } from "@nestjs/platform-express";
import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { q } from "./calc-helpers";
import { Api, startApp, superDb } from "./helpers";
import { G } from "./reg-helpers";
import { actor } from "./wf-helpers";

/**
 * C5-11 (v2, migration 10545): the health badge in the site and company
 * lists (R2-15b) via one aggregate endpoint per page. One source, one
 * number: a site's badge is the dashboard rollup's own region score (M5-6)
 * for the same caller, and a company's badge is its latest FROZEN monthly
 * company score (K7, migration 1181). No row is written by this endpoint.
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

const codesOf = (body: {
  errors?: { code: string; path?: string }[];
}): string[] => (body.errors ?? []).map((e) => `${e.path}:${e.code}`).sort();

describe("C5-11 health badge in lists", () => {
  it("refuses a call without a session", async () => {
    const api = new Api(app);
    expect((await api.raw("get", "/dashboard/site-health/batch?kind=site&ids=00000000-0000-0000-0000-000000000000")).status).toBe(401);
    expect((await api.raw("get", "/dashboard/site-health/batch?kind=company&ids=00000000-0000-0000-0000-000000000000")).status).toBe(401);
  });

  it("rejects a bad kind, bad ids, and more than 100 ids", async () => {
    const a = await actor(app, db, { level: "view", grants: G("dashboard", "view"), regions: [7], modules: null });
    const badKind = await a.api.call("get", "/dashboard/site-health/batch?kind=other&ids=00000000-0000-0000-0000-000000000000");
    expect(badKind.status).toBe(422);
    expect(codesOf(badKind.body)).toContain("/kind:invalid");
    const badId = await a.api.call("get", "/dashboard/site-health/batch?kind=site&ids=not-a-uuid");
    expect(badId.status).toBe(422);
    const empty = await a.api.call("get", "/dashboard/site-health/batch?kind=site");
    expect(empty.status).toBe(422);
    expect(codesOf(empty.body)).toContain("/ids:required");
    const many = Array.from({ length: 101 }, (_, i) => `00000000-0000-0000-0000-${String(i).padStart(12, "0")}`).join(",");
    const over = await a.api.call("get", `/dashboard/site-health/batch?kind=site&ids=${many}`);
    expect(over.status).toBe(422);
    expect(codesOf(over.body)).toContain("/ids:invalid");
  });

  it("the site batch is the rollup region score of each site, and hides sites outside the caller's scope", async () => {
    const sites = await q(db, `SELECT id::text AS id, region_id FROM sites WHERE region_id IS NOT NULL ORDER BY created_at LIMIT 2`);
    expect(sites.length).toBeGreaterThan(0);
    const first = sites[0] as { id: string; region_id: number };
    const a = await actor(app, db, { level: "view", grants: G("dashboard", "view"), regions: [first.region_id], modules: null });
    const health = await a.api.call("get", "/dashboard/health");
    expect(health.status).toBe(200);
    const region = (health.body.by_region as { region_id: number; score: number | null; band: string | null }[])
      .find((r) => r.region_id === first.region_id);
    const unknown = "00000000-0000-0000-0000-000000000000";
    const res = await a.api.call("get", `/dashboard/site-health/batch?kind=site&ids=${first.id},${unknown}`);
    expect(res.status).toBe(200);
    expect(res.body.kind).toBe("site");
    expect(typeof res.body.computed_at).toBe("string");
    expect(res.body.items).toHaveLength(2);
    const mine = res.body.items[0];
    expect(mine.id).toBe(first.id);
    expect(mine.score).toBe(region?.score ?? null);
    expect(mine.band).toBe(region?.band ?? null);
    expect(mine.has_score).toBe(region?.score !== null && region?.score !== undefined);
    expect(mine.direction).toBe("none");
    expect(res.body.items[1]).toEqual(expect.objectContaining({ id: unknown, has_score: false, score: null, band: null }));
    // a site in another region is hidden, not revealed
    const other = (sites as { id: string; region_id: number }[]).find((s) => s.region_id !== first.region_id);
    if (other) {
      const res2 = await a.api.call("get", `/dashboard/site-health/batch?kind=site&ids=${other.id}`);
      expect(res2.status).toBe(200);
      expect(res2.body.items[0]).toEqual(expect.objectContaining({ id: other.id, has_score: false, score: null }));
    }
  });

  it("the company batch is the latest frozen monthly score, with the move against the previous frozen month", async () => {
    const parties = await q(db, `SELECT id::text AS id FROM external_parties ORDER BY created_at LIMIT 1`);
    expect(parties.length).toBeGreaterThan(0);
    const party = parties[0] as { id: string };
    const unknown = "00000000-0000-0000-0000-000000000000";
    await db.query(
      `INSERT INTO company_score_history (party_id, period, total, base, rank, rank_of, factors, frozen_at)
       VALUES ($1, date_trunc('month', CURRENT_DATE - INTERVAL '1 month')::date, 71, 71, 4, 12, '[]'::jsonb, now()),
              ($1, date_trunc('month', CURRENT_DATE)::date, 74, 74, 3, 12, '[]'::jsonb, now())
       ON CONFLICT (party_id, period) DO NOTHING`,
      [party.id],
    );
    try {
      const a = await actor(app, db, { level: "view", grants: G("contractors", "view"), regions: [7], modules: null });
      const res = await a.api.call("get", `/dashboard/site-health/batch?kind=company&ids=${party.id},${unknown}`);
      expect(res.status).toBe(200);
      expect(res.body.kind).toBe("company");
      expect(res.body.items).toHaveLength(2);
      const mine = res.body.items[0];
      expect(mine.id).toBe(party.id);
      expect(mine.has_score).toBe(true);
      expect(mine.score).toBe(74);
      // the band uses the same dashboard.health_bands edges as the health chip
      const health = await a.api.call("get", "/dashboard/health");
      const bands = health.body.bands as { green: number; amber: number };
      expect(mine.band).toBe(74 >= bands.green ? "green" : 74 >= bands.amber ? "amber" : "red");
      expect(mine.period).toMatch(/^\d{4}-\d{2}$/);
      expect(mine.previous_score).toBe(71);
      expect(mine.direction).toBe("up");
      expect(mine.delta).toBe(3);
      expect(mine.rank).toBe(3);
      expect(mine.rank_of).toBe(12);
      expect(res.body.items[1]).toEqual(expect.objectContaining({ id: unknown, has_score: false, score: null, band: null }));
    } finally {
      await db.query(`DELETE FROM company_score_history WHERE party_id = $1`, [party.id]);
    }
  });

  it("the company batch needs the contractors right", async () => {
    const parties = await q(db, `SELECT id::text AS id FROM external_parties ORDER BY created_at LIMIT 1`);
    const a = await actor(app, db, { level: "view", grants: G("dashboard", "view"), regions: [7], modules: null });
    const res = await a.api.call("get", `/dashboard/site-health/batch?kind=company&ids=${(parties[0] as { id: string }).id}`);
    expect(res.status).toBe(403);
  });
});
