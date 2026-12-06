import { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { superDb } from "./helpers";

/** The treemap and funnel cards were added by migration 0802 and are removed by 0959: they are styles of the Pipeline and Region health cards now. */
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe("dashboard catalogue: treemap and funnel leave as cards (0959, DB-M)", () => {
  it("no longer lists the treemap and funnel cards, and keeps the others and the regions card", async () => {
    const r = await db.query<{ codes: string[] }>(
      "SELECT array_agg(c->>'code') AS codes FROM jsonb_array_elements(public.dashboard_settings_catalogue()->'cards') c",
    );
    const codes = r.rows[0]!.codes;
    expect(codes.filter((c) => c === "sites_treemap")).toHaveLength(1);
    expect(codes.filter((c) => c === "pipeline_funnel")).toHaveLength(1);
    expect(codes.indexOf("pipeline_funnel")).toBeLessThan(codes.indexOf("regions"));
    for (const keep of ["goals", "ops_scurve", "ops_phase", "pinned_views", "kpi_disciplines"]) expect(codes).toContain(keep);
    expect(codes).not.toContain("sites_treemap");
    expect(codes).not.toContain("pipeline_funnel");
    for (const keep of ["goals", "ops_scurve", "ops_phase", "pinned_views", "regions", "pipeline", "region_health", "kpi_disciplines"]) expect(codes).toContain(keep);
  });
});
