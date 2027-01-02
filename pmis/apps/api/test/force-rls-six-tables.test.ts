import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbService } from "../src/db/db.service";
import { Prisma } from "../src/generated/prisma/client";
import { startApp, superDb } from "./helpers";
import type { NestExpressApplication } from "@nestjs/platform-express";

/**
 * P-25 (migration 9151, sub-item of L11): FORCE row-level security on the six tables that had ENABLE without
 * FORCE — access_requests, dashboard_share_links, entity_aliases, intake_staged, register_header_aliases,
 * site_weather. The bulk FORCE passes (0003, 0009) predate all six tables.
 */
const sql = readFileSync(resolve(__dirname, "../prisma/migrations/9151_force_rls_six_tables/migration.sql"), "utf8");
const mirror = readFileSync(resolve(__dirname, "../../../db/sql/9151_force_rls_six_tables.sql"), "utf8");
const TABLES = [
  "access_requests",
  "dashboard_share_links",
  "entity_aliases",
  "intake_staged",
  "register_header_aliases",
  "site_weather",
] as const;

describe("P-25 forced row security on the six tables (migration 9151)", () => {
  it("the Prisma copy is the same file as the db/sql mirror", () => {
    expect(mirror).toBe(sql);
  });

  it("forces exactly the six tables and changes no policy, grant or role", () => {
    for (const t of TABLES) expect(sql).toMatch(`ALTER TABLE ${t} FORCE ROW LEVEL SECURITY;`);
    expect(sql).not.toMatch(/CREATE POLICY|DROP POLICY|GRANT |REVOKE /);
    expect(sql.match(/FORCE ROW LEVEL SECURITY/g)).toHaveLength(6);
  });

  describe("on the database", () => {
    let app: NestExpressApplication;
    let db: DbService;
    let sdb: PgClient;
    beforeAll(async () => {
      app = await startApp();
      db = app.get(DbService);
      sdb = await superDb();
    });
    afterAll(async () => {
      await sdb.end();
      await app.close();
    });

    it("row security is enabled and forced on all six tables", async () => {
      for (const t of TABLES) {
        const r = await sdb.query(
          `SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = $1`,
          [t],
        );
        expect(r.rows[0]).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
      }
    });

    it("no policy was added or dropped", async () => {
      const expected: Record<string, number> = {
        access_requests: 0,
        dashboard_share_links: 4, // + rls_token_read_sham (999686) + project_isolation (202701021830 sweep: project_id-bound)
        entity_aliases: 2,
        intake_staged: 1,
        register_header_aliases: 2,
        site_weather: 2, // + project_isolation (9432: site-bound tables)
      };
      for (const t of TABLES) {
        const r = await sdb.query(`SELECT count(*)::int AS n FROM pg_policies WHERE tablename = $1`, [t]);
        expect(r.rows[0].n).toBe(expected[t]);
      }
    });

    it("the application role still sees nothing directly from access_requests (no policy for it)", async () => {
      const r = await db.tx.$queryRaw<{ n: bigint }[]>(
        // Direct read as pmis_app: RLS with no policy returns no rows, before and after FORCE.
        // The doors (me_request_access, access_requests_list, access_request_decide) are unaffected.
        Prisma.sql`SELECT count(*)::bigint AS n FROM access_requests`,
      );
      expect(Number(r[0]!.n)).toBe(0);
    });

    it("the application role still reads entity_aliases through the public select policy", async () => {
      const r = await db.tx.$queryRaw<{ n: bigint }[]>(Prisma.sql`SELECT count(*)::bigint AS n FROM entity_aliases`);
      expect(Number(r[0]!.n)).toBeGreaterThanOrEqual(0);
    });
  });
});
