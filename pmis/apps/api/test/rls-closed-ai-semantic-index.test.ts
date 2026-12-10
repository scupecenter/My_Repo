import type { NestExpressApplication } from "@nestjs/platform-express";
import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, superDb } from "./helpers";

/** ITEM-ASK-SEMANTIC-INDEX (migration 9735): the semantic-index tables are closed to pmis_app by grants AND by row-level security. */
let app: NestExpressApplication;
let db: PgClient;
const TABLES = ["ai_semantic_chunks", "ai_semantic_state"];

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe("closed tables (semantic index, 9735)", () => {
  it("pmis_app holds no privilege on either table", async () => {
    const present = (await db.query(`SELECT t FROM unnest($1::text[]) t WHERE to_regclass('public.' || t) IS NOT NULL`, [TABLES])).rows.map((r) => r.t as string);
    expect(present).toEqual(TABLES);
    for (const t of present) {
      for (const p of ["SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE", "REFERENCES"]) {
        const r = await db.query(`SELECT has_table_privilege('pmis_app', $1, $2) AS ok`, [`public.${t}`, p]);
        expect(r.rows[0].ok, `${t} ${p}`).toBe(false);
      }
    }
  });

  it("row-level security is forced, so a re-applied blanket grant still shows pmis_app no row", async () => {
    const rows = await db.query(`SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relname = ANY($1::text[])`, [TABLES]);
    expect(rows.rows.length).toBe(2);
    for (const r of rows.rows) {
      expect(r.relrowsecurity, r.relname).toBe(true);
      expect(r.relforcerowsecurity, r.relname).toBe(true);
    }
    const t = rows.rows[0].relname as string;
    await db.query("BEGIN");
    try {
      await db.query(`GRANT SELECT ON public.${t} TO pmis_app`);
      await db.query("SET LOCAL ROLE pmis_app");
      const seen = await db.query(`SELECT count(*)::int AS n FROM public.${t}`);
      expect(seen.rows[0].n).toBe(0);
    } finally {
      await db.query("ROLLBACK");
    }
  });

  it("the reset role can read and delete both tables (the plan's wipe)", async () => {
    for (const t of TABLES) {
      const r = await db.query(`SELECT has_table_privilege('pmis_reset_owner', $1, 'SELECT') AS s, has_table_privilege('pmis_reset_owner', $1, 'DELETE') AS d`, [`public.${t}`]);
      expect(r.rows[0], t).toEqual({ s: true, d: true });
    }
  });

  it("the ingest writer refuses an actor call (job context only)", async () => {
    const r = await db.query(`SELECT ai_semantic_upsert('[]'::jsonb)`).catch((e: Error) => e);
    expect(r instanceof Error ? String(r).includes('ingestion job') : false).toBe(true);
  });
});
