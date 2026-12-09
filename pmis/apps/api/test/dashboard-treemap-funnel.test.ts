import { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { superDb } from "./helpers";

/** The treemap and funnel cards were added by migration 0802 and are removed by 0959: they are styles of the Pipeline and Region health cards now. The keep list follows the catalogue as it grows (1235 added hub_cards). */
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
    expect(codes).not.toContain("sites_treemap");
    expect(codes).not.toContain("pipeline_funnel");
    for (const keep of ["goals", "ops_scurve", "ops_phase", "pinned_views", "regions", "pipeline", "region_health", "kpi_disciplines", "hub_cards"]) expect(codes).toContain(keep);
  });
});
