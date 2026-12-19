import { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { superDb } from "./helpers";

/** The treemap and funnel cards are in the card catalogue (migration 0802), once, before the regions card, and the older cards stay. */
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe("dashboard catalogue: treemap and funnel (0802)", () => {
  it("lists both cards once, before regions, and keeps the others", async () => {
    const r = await db.query<{ codes: string[] }>(
      "SELECT array_agg(c->>'code') AS codes FROM jsonb_array_elements(public.dashboard_settings_catalogue()->'cards') c",
    );
    const codes = r.rows[0]!.codes;
    expect(codes.filter((c) => c === "sites_treemap")).toHaveLength(1);
    expect(codes.filter((c) => c === "pipeline_funnel")).toHaveLength(1);
    expect(codes.indexOf("pipeline_funnel")).toBeLessThan(codes.indexOf("regions"));
    for (const keep of ["goals", "ops_scurve", "ops_phase", "pinned_views", "kpi_disciplines"]) expect(codes).toContain(keep);
  });
});
