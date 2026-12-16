import type { NestExpressApplication } from "@nestjs/platform-express";
import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, superDb } from "./helpers";

/** ISDP-09 (migration 12233): the visual-inspection draft table is closed to pmis_app by grants AND forced RLS. */
let app: NestExpressApplication;
let db: PgClient;
const TABLE = "ai_visual_inspections";

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe("closed table (AI visual inspection, 12233)", () => {
  it("pmis_app holds no privilege on the draft table", async () => {
    const present = (await db.query(`SELECT to_regclass('public.' || $1) IS NOT NULL AS ok`, [TABLE])).rows[0].ok;
    expect(present).toBe(true);
    for (const p of ["SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE", "REFERENCES"]) {
      const r = await db.query(`SELECT has_table_privilege('pmis_app', $1, $2) AS ok`, [`public.${TABLE}`, p]);
      expect(r.rows[0].ok, p).toBe(false);
    }
  });

  it("row-level security is forced", async () => {
    const rows = await db.query(
      `SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relname = $1`, [TABLE]);
    expect(rows.rows[0]).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
  });

  it("the reset role can read and delete; the tick refuses a non-job call", async () => {
    const r = await db.query(`SELECT has_table_privilege('pmis_reset_owner', $1, 'SELECT') AS s, has_table_privilege('pmis_reset_owner', $1, 'DELETE') AS d`, [`public.${TABLE}`]);
    expect(r.rows[0]).toEqual({ s: true, d: true });
    const tick = await db.query(`SELECT ai_visual_tick()`).catch((e: Error) => e);
    expect(tick instanceof Error ? String(tick).includes('job door') : false).toBe(true);
  });
});
