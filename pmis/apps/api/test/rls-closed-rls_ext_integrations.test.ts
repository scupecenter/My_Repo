import type { NestExpressApplication } from "@nestjs/platform-express";
import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, superDb } from "./helpers";

/** V2-3 / #3325 (migration 9178): the tables below are closed to pmis_app by grants AND by row-level security. */
let app: NestExpressApplication;
let db: PgClient;
const TABLES = ["ext_integration_settings", "scim_identities", "esign_envelopes", "sync_links", "sync_events", "releases", "release_items", "teams_messages", "teams_meeting_links", "teams_connection_tests", "jira_sync_runs", "slack_messages", "zoom_meetings", "zoom_invites", "zoom_artifacts", "zoom_attendance", "zoom_events", "zoom_decision_links", "zoom_oauth_tokens", "zoom_oauth_states"];

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe("closed tables (V2-3 / #3325)", () => {
  it("pmis_app holds no privilege on any of them", async () => {
    const present = (await db.query(`SELECT t FROM unnest($1::text[]) t WHERE to_regclass('public.' || t) IS NOT NULL`, [TABLES])).rows.map((r) => r.t as string);
    expect(present.length).toBeGreaterThan(0);
    for (const t of present) {
      for (const p of ["SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE", "REFERENCES"]) {
        const r = await db.query(`SELECT has_table_privilege('pmis_app', $1, $2) AS ok`, [`public.${t}`, p]);
        expect(r.rows[0].ok, `${t} ${p}`).toBe(false);
      }
    }
  });

  it("zoom_sync_queue is a closed view over the FORCE-RLS automation_event_outbox (D22)", async () => {
    const kind = (await db.query(`SELECT c.relkind, a.relrowsecurity AS rls, a.relforcerowsecurity AS force
      FROM pg_class c, pg_class a
      WHERE c.relname = 'zoom_sync_queue' AND a.relname = 'automation_event_outbox'
        AND c.relnamespace = 'public'::regnamespace AND a.relnamespace = 'public'::regnamespace`)).rows[0];
    expect(kind).toMatchObject({ relkind: "v", rls: true, force: true });
    for (const p of ["SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE", "REFERENCES"]) {
      const r = await db.query(`SELECT has_table_privilege('pmis_app', 'public.zoom_sync_queue', $1) AS ok`, [p]);
      expect(r.rows[0].ok, `zoom_sync_queue ${p}`).toBe(false);
    }
  });

  it("row-level security is on, so a re-applied blanket grant still shows pmis_app no row", async () => {
    const rows = await db.query(`SELECT relname, relrowsecurity FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relname = ANY($1::text[])`, [TABLES]);
    expect(rows.rows.length).toBeGreaterThan(0);
    for (const r of rows.rows) expect(r.relrowsecurity, r.relname).toBe(true);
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
});
