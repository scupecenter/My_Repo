import { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { superDb } from "./helpers";

/** The hub tiles card is in the card catalogue (migration 1235), once, before the regions card, and the older cards stay. */
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe("dashboard catalogue: hub tiles (1235)", () => {
  it("lists the card once, before regions, and keeps the others", async () => {
    const r = await db.query<{ codes: string[] }>(
      "SELECT array_agg(c->>'code') AS codes FROM jsonb_array_elements(public.dashboard_settings_catalogue()->'cards') c",
    );
    const codes = r.rows[0]!.codes;
    expect(codes.filter((c) => c === "hub_cards")).toHaveLength(1);
    expect(codes.indexOf("hub_cards")).toBeLessThan(codes.indexOf("regions"));
    for (const keep of ["goals", "ops_scurve", "sites_treemap", "region_health", "pinned_views"]) expect(codes).toContain(keep);
  });
});
