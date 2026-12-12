import type { NestExpressApplication } from "@nestjs/platform-express";
import { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { q } from "./calc-helpers";
import { startApp, superDb } from "./helpers";
import { plainAdmin } from "./wf-helpers";

/** R7 add-on (migration 1601, contract 0.15.1601): safety certificate, alert rule and issue raised/closed kinds can be chosen by an outbound destination. */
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

const NEW = ["team_safety_cert", "alert_rule", "snag_raised", "snag_closed", "risk_raised", "risk_changed"];

describe("outbound more kinds 2 (contract 0.15.1601)", () => {
  it("the database list holds the new kinds and keeps the older ones", async () => {
    const rows = await q<{ k: string[] }>(db, `SELECT outbound_event_kinds() AS k`);
    expect(rows[0]!.k).toEqual(expect.arrayContaining([...NEW, "expiry_radar", "task_assigned", "record_approved"]));
  });

  it("a destination may list the new kinds", async () => {
    const admin = await plainAdmin(app, db);
    // An IP literal, not a hostname: saving a webhook resolves the host (SSRF check), and the isolated
    // run has no reliable DNS; like f20-dashboard-settings, which posts https://8.8.8.8/hook.
    const base = { kind: "webhook", label: "Cert hook", target: "https://8.8.8.8/cert", secret: "s".repeat(20), active: true, reason: "Send certificate kinds" };
    const added = await admin.api.call("post", "/settings/integrations/outbound/destinations", { ...base, events: NEW });
    expect(added.status).toBe(201);
    const dest = (added.body.destinations as { id: string; label: string; events: string[] }[]).find((d) => d.label === "Cert hook")!;
    try {
      expect(dest.events).toEqual(expect.arrayContaining(NEW));
    } finally {
      await admin.api.call("post", `/settings/integrations/outbound/destinations/${dest.id}/archive`, { reason: "test cleanup", archived: true });
    }
  });

  it("the register_records trigger function writes the risk kinds", async () => {
    const rows = await q<{ d: string }>(db, `SELECT pg_get_functiondef('public.outbound_on_register_record()'::regprocedure) AS d`);
    expect(rows[0]!.d).toContain("risk_raised");
    expect(rows[0]!.d).toContain("risk_changed");
    const trg = await q<{ n: string }>(db, `SELECT count(*)::text AS n FROM pg_trigger WHERE tgrelid = 'register_records'::regclass AND tgname = 'z_outbound_record'`);
    expect(trg[0]!.n).toBe("1");
  });
});
