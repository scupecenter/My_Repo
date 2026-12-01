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

const NEW = ["team_safety_cert", "alert_rule", "snag_raised", "snag_closed"];

describe("outbound more kinds 2 (contract 0.15.1601)", () => {
  it("the database list holds the new kinds and keeps the older ones", async () => {
    const rows = await q<{ k: string[] }>(db, `SELECT outbound_event_kinds() AS k`);
    expect(rows[0]!.k).toEqual(expect.arrayContaining([...NEW, "expiry_radar", "task_assigned", "record_approved"]));
  });

  it("a destination may list the new kinds", async () => {
    const admin = await plainAdmin(app, db);
    const base = { kind: "webhook", label: "Cert hook", target: "https://example.com/cert", secret: "s".repeat(20), active: true, reason: "Send certificate kinds" };
    const added = await admin.api.call("post", "/settings/integrations/outbound/destinations", { ...base, events: NEW });
    expect(added.status).toBe(201);
    const dest = (added.body.destinations as { id: string; label: string; events: string[] }[]).find((d) => d.label === "Cert hook")!;
    try {
      expect(dest.events).toEqual(expect.arrayContaining(NEW));
    } finally {
      await admin.api.call("post", `/settings/integrations/outbound/destinations/${dest.id}/archive`, { reason: "test cleanup", archived: true });
    }
  });
});
