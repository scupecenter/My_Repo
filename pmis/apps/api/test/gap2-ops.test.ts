import type { NestExpressApplication } from "@nestjs/platform-express";
import { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, superDb } from "./helpers";
import { plainAdmin } from "./wf-helpers";

/**
 * GAP2-12..18 operations automation (migration 9121): settings default off and save admin-only with reason +
 * If-Match; the settings sandbox tests before it promotes; client errors aggregate and alert at the
 * threshold; report subscriptions and retention holds save through their audited doors.
 */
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

describe("gap2 ops (9121)", () => {
  it("defaults off, saves, sandboxes, aggregates client errors, subscribes and holds", async () => {
    const admin = await plainAdmin(app, db);
    const cur = await admin.api.call("get", "/settings/gap2-ops");
    expect(cur.status).toBe(200);
    expect(cur.body.config.warehouse_auto_po.enabled).toBe(false);
    expect(cur.body.config.retention.deletion_enabled).toBe(false);
    const config = {
      ...cur.body.config,
      client_error_alert: { enabled: true, threshold: 2, window_minutes: 60, cooldown_minutes: 0 },
      report_subscriptions: { enabled: true, max_subscribers: 5 },
    };
    const saved = await admin.api.call("put", "/settings/gap2-ops",
      { reason: "gap2 ops test", config }, { "If-Match": cur.headers.etag as string });
    expect(saved.status).toBe(200);
    expect(saved.body.version).toBe(cur.body.version + 1);

    // Sandbox: draft the same envelope, test (dry-run), then promote.
    const draft = await admin.api.call("post", "/settings/sandbox", { setting_key: "gap2.ops", proposed: { version: saved.body.version, config }, reason: "sandbox test" });
    expect(draft.status).toBe(201);
    const tested = await admin.api.call("post", `/settings/sandbox/${draft.body.id}/test`);
    expect(tested.status).toBe(200);
    expect(tested.body.test_result.ok).toBe(true);
    const promoted = await admin.api.call("post", `/settings/sandbox/${draft.body.id}/promote`, { reason: "promote test" });
    expect(promoted.status).toBe(200);
    expect(promoted.body.version).toBe(saved.body.version + 1);

    // Client errors aggregate by fingerprint and alert at the threshold.
    const fp = "gap2-test-fingerprint";
    const first = await admin.api.call("post", "/gap2/client-errors", { fingerprint: fp, message: "boom", path: "/x" });
    expect(first.status).toBe(202);
    expect(first.body.alert_due).toBe(false);
    const second = await admin.api.call("post", "/gap2/client-errors", { fingerprint: fp, message: "boom", path: "/x" });
    expect(second.body.occurrences).toBe(2);
    expect(second.body.alert_due).toBe(true);
    const list = await admin.api.call("get", "/settings/client-errors");
    expect((list.body as { fingerprint: string }[]).some((e) => e.fingerprint === fp)).toBe(true);

    // Subscription + retention hold doors.
    const me = await db.query("SELECT id::text AS id FROM users ORDER BY id LIMIT 1");
    const sub = await admin.api.call("post", "/settings/report-subscriptions", { schedule_id: "weekly-pack", subscriber_user_id: me.rows[0].id, active: true, reason: "subscribe test" });
    expect(sub.status).toBe(200);
    const hold = await admin.api.call("post", "/settings/retention-legal/holds", { type_key: "gecol", entity_id: "00000000-0000-0000-0000-000000000001", active: true, reason: "legal hold test" });
    expect(hold.status).toBe(200);
    const ret = await admin.api.call("get", "/settings/retention-legal");
    expect(ret.body.holds.length).toBeGreaterThan(0);
  });
});
