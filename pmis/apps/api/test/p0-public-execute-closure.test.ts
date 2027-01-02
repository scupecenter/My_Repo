import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { NestExpressApplication } from "@nestjs/platform-express";
import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, superDb } from "./helpers";

/**
 * P0 broad grants (migration 202701011401): no SECURITY DEFINER function in
 * schema public is EXECUTE-able by PUBLIC, and neither are the audit-named
 * helpers data_reset_deleting() / system_user_id(). The named system roles
 * (sham_app first) keep EXECUTE, so doors, policies, guards and jobs keep
 * working; any other database login reaches nothing. The public-execute
 * allowlist is empty and app_grants.sql re-runs the sweep at deploy time.
 */
const sql = readFileSync(
  resolve(__dirname, "../prisma/migrations/202701011401_p0_public_execute_closure/migration.sql"),
  "utf8",
);
const mirror = readFileSync(resolve(__dirname, "../../../db/sql/202701011401_p0_public_execute_closure.sql"), "utf8");
const grants = readFileSync(resolve(__dirname, "../../../db/sql/app_grants.sql"), "utf8");
const allowlist = readFileSync(resolve(__dirname, "../../../tools/checks/public-execute-allowlist.txt"), "utf8");

describe("P0 PUBLIC EXECUTE closure (migration 202701011401)", () => {
  it("the Prisma copy is the same file as the db/sql mirror", () => {
    expect(mirror).toBe(sql);
  });

  it("the allowlist carries no entry and app_grants re-runs the sweep", () => {
    const entries = allowlist
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith("#"));
    expect(entries).toEqual([]);
    expect(grants).toContain("p0_public_execute_sweep()");
  });

  describe("on the database", () => {
    let app: NestExpressApplication;
    let db: PgClient;
    beforeAll(async () => {
      app = await startApp();
      db = await superDb();
    });
    afterAll(async () => {
      await db.end();
      await app.close();
    });

    it("no definer function or named helper is EXECUTE-able by PUBLIC", async () => {
      const r = await db.query(
        `SELECT p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' AS sig
           FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
          WHERE n.nspname = 'public' AND p.prokind IN ('f', 'p')
            AND (p.prosecdef OR p.proname IN ('data_reset_deleting', 'system_user_id'))
            AND has_function_privilege('public', p.oid, 'EXECUTE')
          ORDER BY 1`,
      );
      expect(r.rows.map((x) => x.sig)).toEqual([]);
    });

    it("sham_app keeps EXECUTE on the named helpers and the sweep is idempotent", async () => {
      for (const fn of ["public.data_reset_deleting()", "public.system_user_id()"]) {
        const r = await db.query(`SELECT has_function_privilege('sham_app', $1, 'EXECUTE') AS ok`, [fn]);
        expect(r.rows[0].ok, `sham_app EXECUTE on ${fn}`).toBe(true);
        const pub = await db.query(`SELECT has_function_privilege('public', $1, 'EXECUTE') AS ok`, [fn]);
        expect(pub.rows[0].ok, `PUBLIC EXECUTE on ${fn}`).toBe(false);
      }
      const swept = await db.query(`SELECT public.p0_public_execute_sweep() AS n`);
      expect(swept.rows[0].n).toBe(0);
      // The helpers still answer in a sham_app session.
      await db.query(`SET ROLE sham_app`);
      try {
        const r = await db.query(
          `SELECT public.data_reset_deleting() AS deleting, public.system_user_id() IS NOT NULL AS system_user`,
        );
        expect(r.rows[0].deleting).toBe(false);
        expect(r.rows[0].system_user).toBe(true);
      } finally {
        await db.query(`RESET ROLE`);
      }
    });
  });
});
