import type { NestExpressApplication } from "@nestjs/platform-express";
import { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { q } from "./calc-helpers";
import { startApp, superDb } from "./helpers";
import { plainAdmin } from "./wf-helpers";

/** R7 (migration 1575, contract 0.15.1575): SLA, expiry and due date notification kinds can be chosen by an outbound destination. */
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

const NEW = ["sla_not_started", "sla_missing_attachment", "sla_escalation", "sla_near_max", "sla_exceeded", "sla_record_breach", "sla_record_warning", "sla_record_overdue", "sla_task_warning", "sla_task_overdue", "due_date", "expiry_radar"];

describe("outbound more kinds (contract 0.15.1575)", () => {
  it("the database list holds the new kinds and keeps the old ones", async () => {
    const rows = await q<{ k: string[] }>(db, `SELECT outbound_event_kinds() AS k`);
    expect(rows[0]!.k).toEqual(expect.arrayContaining([...NEW, "task_assigned", "record_approved"]));
  });

  it("a destination may list the new kinds; an unknown kind is refused", async () => {
    const admin = await plainAdmin(app, db);
    // An IP literal, not a hostname: saving a webhook resolves the host (SSRF check), and the isolated
    // run has no reliable DNS; like f20-dashboard-settings, which posts https://8.8.8.8/hook.
    const base = { kind: "webhook", label: "SLA hook", target: "https://8.8.8.8/sla", secret: "s".repeat(20), active: true, reason: "Send SLA kinds" };
    expect((await admin.api.call("post", "/settings/integrations/outbound/destinations", { ...base, events: ["no_such_kind"] })).status).toBe(422);
    // 5066 (contract 0.15.2785) made sla_escalation (and approval_due) chat-only; a webhook lists every other new kind.
    const hookKinds = NEW.filter((k) => k !== "sla_escalation");
    const added = await admin.api.call("post", "/settings/integrations/outbound/destinations", { ...base, events: hookKinds });
    expect(added.status).toBe(201);
    const dest = (added.body.destinations as { id: string; label: string; events: string[] }[]).find((d) => d.label === "SLA hook")!;
    try {
      expect(dest.events).toEqual(expect.arrayContaining(hookKinds));
    } finally {
      await admin.api.call("post", `/settings/integrations/outbound/destinations/${dest.id}/archive`, { reason: "test cleanup", archived: true });
    }
  });
});
