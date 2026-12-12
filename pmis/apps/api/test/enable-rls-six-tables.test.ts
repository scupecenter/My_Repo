import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { superDb } from "./helpers";

/**
 * P-25 (sub-item of L11): the six tables that carried row-level security ENABLED without FORCE -
 * access_requests (0873), dashboard_share_links (0561, RLS 1120), entity_aliases (0930), intake_staged (1629),
 * register_header_aliases (1621) and site_weather (2770) - are now FORCED by migration 9151. The bulk FORCE
 * passes (0003, 0009) predate all six tables. This test pins the state: RLS enabled AND forced on every one of
 * them. Supersedes the not-forced guard of PR #3502, which was the pre-FORCE state.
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

  it("all six tables are FORCED (migration 9151)", async () => {
    const { rows } = await db.query(
      `SELECT c.relname, c.relforcerowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname = ANY($1::text[])`,
      [TABLES as unknown as string[]],
    );
    for (const r of rows) expect(r.relforcerowsecurity).toBe(true);
  });
});
