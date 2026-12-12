import type { NestExpressApplication } from "@nestjs/platform-express";
import { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { q } from "./calc-helpers";
import { startApp, superDb } from "./helpers";
import { plainAdmin } from "./wf-helpers";

/** Migration 8108: record_rejected, record_cancelled and gate_passed complete the outbound catalog; default mail kinds are the recommended list, sending stays off. */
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

const NEW = ["record_rejected", "record_cancelled", "gate_passed"];

describe("outbound catalog complete (migration 8108)", () => {
  it("the database list holds the new kinds and keeps the earlier ones", async () => {
    const rows = await q<{ k: string[] }>(db, `SELECT outbound_event_kinds() AS k`);
    expect(rows[0]!.k).toEqual(expect.arrayContaining([...NEW, "expiry_radar", "snag_raised", "record_approved"]));
  });

  it("a destination may list the new kinds", async () => {
    const admin = await plainAdmin(app, db);
    // An IP literal, not a hostname: saving a webhook resolves the host (SSRF check), and the isolated
    // run has no reliable DNS; like f20-dashboard-settings, which posts https://8.8.8.8/hook.
    const base = { kind: "webhook", label: "Gate hook", target: "https://8.8.8.8/gate", secret: "s".repeat(20), active: true, reason: "Send gate kinds" };
    const added = await admin.api.call("post", "/settings/integrations/outbound/destinations", { ...base, events: NEW });
    expect(added.status).toBe(201);
    const dest = (added.body.destinations as { id: string; label: string; events: string[] }[]).find((d) => d.label === "Gate hook")!;
    try {
      expect(dest.events).toEqual(expect.arrayContaining(NEW));
    } finally {
      await admin.api.call("post", `/settings/integrations/outbound/destinations/${dest.id}/archive`, { reason: "test cleanup", archived: true });
    }
  });

  it("the register trigger emits record_rejected and sending is still off by default", async () => {
    const rows = await q<{ d: string }>(db, `SELECT pg_get_functiondef('public.outbound_on_register_record()'::regprocedure) AS d`);
    expect(rows[0]!.d).toContain("record_rejected");
    const enabled = await q<{ v: string | null }>(
      db,
      `SELECT (SELECT value #>> '{}' FROM settings WHERE key = 'integrations.outbound_enabled') AS v`,
    );
    expect(enabled[0]!.v ?? "false").toBe("false");
  });

  it("default mail kinds are the recommended catalogue kinds", async () => {
    const rows = await q<{ kinds: string[]; recommended: string[] }>(
      db,
      `SELECT (SELECT coalesce(jsonb_agg(x ORDER BY x), '[]'::jsonb) FROM jsonb_array_elements_text(
                 coalesce((SELECT value FROM settings WHERE key = 'mail.notification_kinds'), '[]'::jsonb)) x) AS kinds,
              (SELECT coalesce(jsonb_agg(c ->> 'kind' ORDER BY c ->> 'kind'), '[]'::jsonb)
                 FROM jsonb_array_elements(mail_kind_catalogue()) c WHERE (c ->> 'recommended')::boolean) AS recommended`,
    );
    expect(rows[0]!.recommended.length).toBeGreaterThan(0);
    expect(rows[0]!.kinds).toEqual(expect.arrayContaining(rows[0]!.recommended));
  });

  it("gate_passed has a stored-event emit point and both switches stay off", async () => {
    const rows = await q<{ scan: string; tbl: string | null; setting: string | null; enabled: string | null }>(
      db,
      `SELECT pg_get_functiondef('public.gate_passed_scan(uuid)'::regprocedure) AS scan,
              to_regclass('public.gate_passed_events')::text AS tbl,
              (SELECT value #>> '{}' FROM settings WHERE key = 'integrations.gate_passed_enabled') AS setting,
              (SELECT value #>> '{}' FROM settings WHERE key = 'integrations.outbound_enabled') AS enabled`,
    );
    expect(rows[0]!.tbl).toBe("gate_passed_events");
    expect(rows[0]!.scan).toContain("gate_passed_events");
    expect(rows[0]!.scan).toContain("outbound_enabled_now()");
    expect(rows[0]!.setting ?? "false").toBe("false");
    expect(rows[0]!.enabled ?? "false").toBe("false");
    // with both switches off the scan stores and emits nothing
    const site = await q<{ id: string }>(db, `SELECT id FROM sites LIMIT 1`);
    if (site[0]) {
      const scanned = await q<{ n: number }>(db, `SELECT gate_passed_scan($1::uuid) AS n`, [site[0].id]);
      expect(scanned[0]!.n).toBe(0);
    }
  });
});
