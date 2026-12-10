import { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { superDb } from "./helpers";

/** The "Issues by cause" card is in the card catalogue (migration 0980), once, before the regions card, and the older cards stay. */
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe("dashboard catalogue: Issues by cause card (0980)", () => {
  it("lists the card once, before regions, and keeps the issues and GECOL cards", async () => {
    const r = await db.query<{ codes: string[] }>(
      "SELECT array_agg(c->>'code') AS codes FROM jsonb_array_elements(public.dashboard_settings_catalogue()->'cards') c",
    );
    const codes = r.rows[0]!.codes;
    expect(codes.filter((c) => c === "ops_issue_causes")).toHaveLength(1);
    expect(codes.indexOf("ops_issue_causes")).toBeLessThan(codes.indexOf("regions"));
    for (const keep of ["ops_gecol_hlc", "goals", "ops_scurve"]) expect(codes).toContain(keep);   // sites_treemap left the catalogue on main (0959: the treemap is a style of Region health)
    for (const keep of ["ops_gecol_hlc", "goals", "ops_scurve"]) expect(codes).toContain(keep);
  });
});
