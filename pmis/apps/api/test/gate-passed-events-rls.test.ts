import type { NestExpressApplication } from "@nestjs/platform-express";
import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, superDb } from "./helpers";

/** P-M8 (migration 9156): gate_passed_events (8108) has row-level security by the site's region, and pmis_app
 * loses direct writes (REVOKE in app_grants.sql). The only writer stays gate_passed_scan (owner pmis_definer). */
let app: NestExpressApplication;
let db: PgClient;
let siteId: string;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  const site = await db.query(
    `INSERT INTO sites (site_code, name, region_id, workflow_version_id, updated_at)
     SELECT 'ZZ-GPE-1', 'gate passed rls test', 1, id, now() FROM workflow_definitions WHERE version = 1 RETURNING id`,
  );
  siteId = site.rows[0].id;
  await db.query(`INSERT INTO gate_passed_events (site_id, gate_code, gate_date) VALUES ($1, 'te_gate', '2026-12-08')`, [siteId]);
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe("gate_passed_events row security (P-M8)", () => {
  it("pmis_app cannot insert, update or delete the stored events", async () => {
    await db.query("SET ROLE pmis_app");
    try {
      await expect(
        db.query(`INSERT INTO gate_passed_events (site_id, gate_code, gate_date) VALUES ($1, 'te_gate_2', '2026-12-08')`, [siteId]),
      ).rejects.toThrow();
      await expect(db.query(`UPDATE gate_passed_events SET gate_code = 'x' WHERE site_id = $1`, [siteId])).rejects.toThrow();
      await expect(db.query(`DELETE FROM gate_passed_events WHERE site_id = $1`, [siteId])).rejects.toThrow();
    } finally {
      await db.query("RESET ROLE");
    }
  });

  it("pmis_app reads a row only in the region of its site", async () => {
    await db.query("SET ROLE pmis_app");
    try {
      await db.query(`SELECT set_config('app.region_ids', '1', false)`);
      const seen = await db.query(`SELECT count(*)::int AS n FROM gate_passed_events WHERE site_id = $1`, [siteId]);
      expect(seen.rows[0].n).toBe(1);
      await db.query(`SELECT set_config('app.region_ids', '2', false)`);
      const hidden = await db.query(`SELECT count(*)::int AS n FROM gate_passed_events WHERE site_id = $1`, [siteId]);
      expect(hidden.rows[0].n).toBe(0);
    } finally {
      await db.query("RESET ROLE");
      await db.query(`SELECT set_config('app.region_ids', '*', false)`);
    }
  });

  it("the definer still writes: the seed path and gate_passed_scan are not affected", async () => {
    // pmis_definer is BYPASSRLS; a second row lands through the owning connection without any region context.
    await db.query(`INSERT INTO gate_passed_events (site_id, gate_code, gate_date) VALUES ($1, 'te_gate_3', '2026-12-08')`, [siteId]);
    const rows = await db.query(`SELECT count(*)::int AS n FROM gate_passed_events WHERE site_id = $1`, [siteId]);
    expect(rows.rows[0].n).toBe(2);
  });
});
import type { NestExpressApplication } from "@nestjs/platform-express";
import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, superDb } from "./helpers";

/** P-M8 (migration 9156): gate_passed_events (8108) has row-level security by the site's region, and sham_app
 * loses direct writes (REVOKE in app_grants.sql). The only writer stays gate_passed_scan (owner sham_definer). */
let app: NestExpressApplication;
let db: PgClient;
let siteId: string;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  const site = await db.query(
    `INSERT INTO sites (site_code, name, region_id, workflow_version_id, updated_at)
     SELECT 'ZZ-GPE-1', 'gate passed rls test', 1, id, now() FROM workflow_definitions WHERE version = 1 RETURNING id`,
  );
  siteId = site.rows[0].id;
  await db.query(`INSERT INTO gate_passed_events (site_id, gate_code, gate_date) VALUES ($1, 'te_gate', '2026-12-08')`, [siteId]);
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe("gate_passed_events row security (P-M8)", () => {
  it("sham_app cannot insert, update or delete the stored events", async () => {
    await db.query("SET ROLE sham_app");
    try {
      await expect(
        db.query(`INSERT INTO gate_passed_events (site_id, gate_code, gate_date) VALUES ($1, 'te_gate_2', '2026-12-08')`, [siteId]),
      ).rejects.toThrow();
      await expect(db.query(`UPDATE gate_passed_events SET gate_code = 'x' WHERE site_id = $1`, [siteId])).rejects.toThrow();
      await expect(db.query(`DELETE FROM gate_passed_events WHERE site_id = $1`, [siteId])).rejects.toThrow();
    } finally {
      await db.query("RESET ROLE");
    }
  });

  it("sham_app reads a row only in the region of its site", async () => {
    await db.query("SET ROLE sham_app");
    try {
      await db.query(`SELECT set_config('app.region_ids', '1', false)`);
      const seen = await db.query(`SELECT count(*)::int AS n FROM gate_passed_events WHERE site_id = $1`, [siteId]);
      expect(seen.rows[0].n).toBe(1);
      await db.query(`SELECT set_config('app.region_ids', '2', false)`);
      const hidden = await db.query(`SELECT count(*)::int AS n FROM gate_passed_events WHERE site_id = $1`, [siteId]);
      expect(hidden.rows[0].n).toBe(0);
    } finally {
      await db.query("RESET ROLE");
      await db.query(`SELECT set_config('app.region_ids', '*', false)`);
    }
  });

  it("the definer still writes: the seed path and gate_passed_scan are not affected", async () => {
    // pmis_definer is BYPASSRLS; a second row lands through the owning connection without any region context.
    await db.query(`INSERT INTO gate_passed_events (site_id, gate_code, gate_date) VALUES ($1, 'te_gate_3', '2026-12-08')`, [siteId]);
    const rows = await db.query(`SELECT count(*)::int AS n FROM gate_passed_events WHERE site_id = $1`, [siteId]);
    expect(rows.rows[0].n).toBe(2);
  });
});
