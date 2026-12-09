import type { NestExpressApplication } from "@nestjs/platform-express";
import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, superDb } from "./helpers";

/** V2-9 / #3166: site_readiness (4273) has row-level security (enabled and forced, one policy for the definer) and pmis_app has no write grant on it. */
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

describe("site_readiness is closed to the app role", () => {
  it("has row-level security enabled and forced", async () => {
    const r = await db.query(`SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE oid = 'public.site_readiness'::regclass`);
    expect(r.rows[0]).toMatchObject({ relrowsecurity: true, relforcerowsecurity: true });
  });
  it("pmis_app cannot write it, and sees no row without a policy", async () => {
    for (const p of ["INSERT", "UPDATE", "DELETE", "TRUNCATE"]) {
      const r = await db.query(`SELECT has_table_privilege('pmis_app', 'public.site_readiness', $1) AS ok`, [p]);
      expect(r.rows[0].ok, p).toBe(false);
    }
    const pol = await db.query(`SELECT count(*)::int AS n FROM pg_policies WHERE schemaname = 'public' AND tablename = 'site_readiness' AND 'pmis_app' = ANY(roles)`);
    expect(pol.rows[0].n).toBe(0);
  });
});
