import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, superDb } from "./helpers";
import type { NestExpressApplication } from "@nestjs/platform-express";

/**
 * Strix 2026-12-18 (migration 9997): no row-level-security policy applies to PUBLIC.
 * A CREATE POLICY without TO binds every present and future role; the sweep re-points
 * each such policy at the named application / migrator / reset / door-owner roles,
 * predicates untouched, and app_grants.sql re-runs it on every deployment.
 */
const sql = readFileSync(resolve(__dirname, "../prisma/migrations/9997_rls_policy_roles/migration.sql"), "utf8");
const mirror = readFileSync(resolve(__dirname, "../../../db/sql/9997_rls_policy_roles.sql"), "utf8");
const grants = readFileSync(resolve(__dirname, "../../../db/sql/app_grants.sql"), "utf8");

describe("RLS policy roles (migration 9997)", () => {
  it("the Prisma copy is the same file as the db/sql mirror", () => {
    expect(mirror).toBe(sql);
  });

  it("the sweep names only the legitimate roles and app_grants re-runs it at deploy", () => {
    for (const role of ["sham_app", "pmis_app", "sham_migrator", "pmis_migrator", "sham_reset_owner", "pmis_reset_owner", "sham_definer", "pmis_definer", "sham_identity_owner", "pmis_identity_owner"]) {
      expect(sql).toContain(`'${role}'`);
    }
    expect(sql).toContain("ALTER POLICY %I ON %I.%I TO %s");
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.rls_policy_roles_sweep() FROM PUBLIC");
    expect(grants).toContain("rls_policy_roles_sweep()");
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

    it("no policy in the public or admin schemas applies to PUBLIC", async () => {
      const r = await db.query(
        `SELECT count(*)::int AS n FROM pg_policy p
           JOIN pg_class c ON c.oid = p.polrelid
           JOIN pg_namespace ns ON ns.oid = c.relnamespace
          WHERE p.polroles = '{0}' AND ns.nspname IN ('public', 'sham_admin', 'pmis_admin')`,
      );
      expect(r.rows[0].n).toBe(0);
    });

    it("the sweep is idempotent and the application role keeps its policy access", async () => {
      const swept = await db.query(`SELECT public.rls_policy_roles_sweep() AS n`);
      expect(swept.rows[0].n).toBe(0);
      const named = await db.query(
        `SELECT count(*)::int AS n FROM pg_policies
          WHERE schemaname = 'public' AND roles && ARRAY['sham_app', 'pmis_app']::name[]`,
      );
      expect(named.rows[0].n).toBeGreaterThan(0);
    });
  });
});
