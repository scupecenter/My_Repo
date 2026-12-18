import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { superDb } from "./helpers";

/**
 * P-25 (sub-item of L11): the six tables that carry row-level security ENABLED without FORCE -
 * access_requests (0873), dashboard_share_links (0561, RLS 1120), entity_aliases (0930), intake_staged (1629),
 * register_header_aliases (1621) and site_weather (2770). The bulk FORCE passes (0003, 0009) predate all six
 * tables. This test pins the approved state: RLS enabled, NOT forced, on every one of them. The FORCE variant
 * (migration 9151 on build/p-25-force-rls-six) is pending Ahmed's decision; until then no migration may flip
 * relforcerowsecurity on these tables.
 */
const TABLES = [
  "access_requests",
  "dashboard_share_links",
  "entity_aliases",
  "intake_staged",
  "register_header_aliases",
  "site_weather",
] as const;

describe("P-25 row security enabled without FORCE on the six tables", () => {
  let db: PgClient;
  beforeAll(async () => {
    db = await superDb();
  });
  afterAll(async () => {
    await db.end();
  });

  it("all six tables exist and have row-level security enabled", async () => {
    const { rows } = await db.query(
      `SELECT c.relname, c.relrowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname = ANY($1::text[]) ORDER BY c.relname`,
      [TABLES as unknown as string[]],
    );
    expect(rows.map((r: { relname: string }) => r.relname)).toEqual([...TABLES].sort());
    for (const r of rows) expect(r.relrowsecurity).toBe(true);
  });

  it("none of the six tables is FORCED (the FORCE migration stays pending)", async () => {
    const { rows } = await db.query(
      `SELECT c.relname, c.relforcerowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname = ANY($1::text[])`,
      [TABLES as unknown as string[]],
    );
    for (const r of rows) expect(r.relforcerowsecurity).toBe(false);
  });
});
