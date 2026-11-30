import { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { superDb } from "./helpers";

/** The CPI card is in the card catalogue (migration 1052), once, before the regions card, and the older cards stay. */
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe("dashboard catalogue: CPI card (1052)", () => {
  it("lists the card once, before regions, and keeps the older cards", async () => {
    const r = await db.query<{ codes: string[] }>(
      "SELECT array_agg(c->>'code') AS codes FROM jsonb_array_elements(public.dashboard_settings_catalogue()->'cards') c",
    );
    const codes = r.rows[0]!.codes;
    expect(codes.filter((c) => c === "ops_cpi")).toHaveLength(1);
    expect(codes.indexOf("ops_cpi")).toBeLessThan(codes.indexOf("regions"));
    for (const keep of ["ops_gecol_hlc", "goals", "ops_scurve", "sites_treemap"]) expect(codes).toContain(keep);
  });
});
