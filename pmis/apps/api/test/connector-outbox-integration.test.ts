import type { NestExpressApplication } from "@nestjs/platform-express";
import { Client as PgClient } from "pg";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  adminApi, notificationSettingsLock, releaseNotificationSettingsLock,
  startApp, superDb, type Api,
} from "./helpers";

/**
 * Packages 2/3/4/51 (migration 9999891): EVERY outbound delivery — Teams
 * and non-Teams (webhook, Slack chat, email record, mock channel and
 * recipient rows) — lives on the ONE automation_event_outbox. The legacy
 * outbound_deliveries table receives no row: enqueue doors write the
 * outbox and a direct legacy insert is redirected there.
 */
let app: NestExpressApplication;
let db: PgClient;
let lock: PgClient;
let admin: Api;
const B = "/settings/integrations/outbound";
const destIds: string[] = [];

async function setMaster(on: boolean): Promise<void> {
  const g = await admin.call("get", B);
  if (g.body.enabled === on) return;
  const r = await admin.call("put", `${B}/enabled`,
    { reason: "outbox integration test", enabled: on },
    { "If-Match": `"${g.body.version}"` });
  expect(r.status).toBe(200);
}

async function destination(kind: string, target: string): Promise<string> {
  const id = randomUUID();
  await db.query(
    `INSERT INTO outbound_destinations (id, kind, label, target, secret_enc, events, active)
     VALUES ($1, $2, $3, $4, 'sealed-test-value', ARRAY['task_assigned'], true)`,
    [id, kind, `outbox-${kind}-${id.slice(0, 8)}`, target]);
  destIds.push(id);
  return id;
}

async function enqueue(dest: string | null, notification: string,
  channel: string | null = null, recipient: string | null = null): Promise<string | null> {
  const r = await db.query(
    `SELECT public.outbound_delivery_enqueue($1, 'task_assigned', $2,
       '{"event":"task_assigned","title":"Outbox"}'::jsonb, $3, $4) AS id`,
    [dest, notification, channel, recipient]);
  return r.rows[0].id as string | null;
}

beforeAll(async () => {
  lock = await notificationSettingsLock();
  app = await startApp();
  db = await superDb();
  admin = (await adminApi(app, db)).api;
  await setMaster(true);
  await db.query(`UPDATE outbound_channels SET enabled = true WHERE channel = 'mock'`);
}, 600_000);

afterAll(async () => {
  try {
    await setMaster(false);
    await db.query(`UPDATE outbound_channels SET enabled = false WHERE channel = 'mock'`);
    await db.query(
      `DELETE FROM automation_event_outbox
        WHERE subject ? 'outbound_delivery'
          AND subject ->> 'destination_id' = ANY($1::text[])`, [destIds]);
    await db.query(`DELETE FROM outbound_destinations WHERE id = ANY($1::uuid[])`, [destIds]);
  } finally {
    await db.end();
    await app.close();
    await releaseNotificationSettingsLock(lock);
  }
});

describe("one automation outbox for every outbound delivery (9999891)", () => {
  it("Teams and non-Teams enqueue on the outbox only, deduped", async () => {
    const webhook = await destination("webhook", "https://example.com/hook");
    const slack = await destination("chat", "https://hooks.slack.com/services/T/B/X");
    const teams = await destination("chat", "https://example.webhook.office.com/hook");
    const email = await destination("email", "ops@example.test");
    const mock = await destination("mock", "mock-recipient-outbox");
    const cases: [string, string, string][] = [
      [webhook, "outbound", "delivery"],
      [slack, "outbound", "delivery"],
      [teams, "teams", "chat_delivery"],
      [email, "outbound", "delivery"],
      [mock, "outbound", "delivery"],
    ];
    const ids: string[] = [];
    for (const [dest, source, event] of cases) {
      const notification = randomUUID();
      const id = await enqueue(dest, notification);
      expect(id).toBeTruthy();
      ids.push(id!);
      expect(await enqueue(dest, notification)).toBeNull(); // dedupe identity
      const row = (await db.query(
        `SELECT source, event, status, subject FROM automation_event_outbox WHERE id = $1`,
        [id])).rows[0];
      expect(row.source).toBe(source);
      expect(row.event).toBe(event);
      expect(row.status).toBe("pending");
      expect(row.subject).toMatchObject({
        outbound_delivery: true, destination_id: dest,
        notification_id: notification, legacy_status: "queued",
      });
    }
    const recipient = randomUUID();
    const recipientRow = await enqueue(null, randomUUID(), "sms", recipient);
    expect(recipientRow).toBeTruthy();
    const rr = (await db.query(
      `SELECT subject FROM automation_event_outbox WHERE id = $1`,
      [recipientRow])).rows[0];
    expect(rr.subject).toMatchObject({ channel: "sms", recipient_id: recipient });
    const legacy = await db.query(`SELECT count(*)::int AS n FROM outbound_deliveries`);
    expect(legacy.rows[0].n).toBe(0);

    // A direct legacy insert is redirected; no legacy row is written.
    const directNotification = randomUUID();
    await db.query(
      `INSERT INTO outbound_deliveries (destination_id, event, notification_id, payload)
       VALUES ($1, 'task_assigned', $2, '{"event":"task_assigned"}'::jsonb)`,
      [webhook, directNotification]);
    const afterDirect = await db.query(`SELECT count(*)::int AS n FROM outbound_deliveries`);
    expect(afterDirect.rows[0].n).toBe(0);
    const redirected = await db.query(
      `SELECT id FROM automation_event_outbox
        WHERE subject ? 'outbound_delivery'
          AND subject ->> 'notification_id' = $1`, [directNotification]);
    expect(redirected.rows.length).toBe(1);

    // The one worker claim takes webhook + Slack + Teams together, once.
    const claimed = (await db.query(`SELECT id::text AS id FROM outbound_claim(50)`)).rows
      .map((r: { id: string }) => r.id);
    for (const id of ids.slice(0, 3)) expect(claimed).toContain(id);
    const claimedAgain = (await db.query(`SELECT id::text AS id FROM outbound_claim(50)`)).rows
      .map((r: { id: string }) => r.id);
    for (const id of ids.slice(0, 3)) expect(claimedAgain).not.toContain(id);

    // Mark sent, dead-letter, admin requeue and the delivery page.
    await db.query(`SELECT public.connector_outbox_mark($1, true, 200, NULL)`, [ids[2]]);
    const sent = (await db.query(
      `SELECT status, subject ->> 'legacy_status' AS legacy
         FROM automation_event_outbox WHERE id = $1`, [ids[2]])).rows[0];
    expect(sent).toMatchObject({ status: "done", legacy: "sent" });
    await db.query(`UPDATE automation_event_outbox SET attempts = 5 WHERE id = $1`, [ids[0]]);
    await db.query(`SELECT public.connector_outbox_mark($1, false, 503, 'HTTP 503')`, [ids[0]]);
    const dead = (await db.query(
      `SELECT subject ->> 'legacy_status' AS legacy FROM automation_event_outbox WHERE id = $1`,
      [ids[0]])).rows[0];
    expect(dead.legacy).toBe("dead");
    const requeue = await admin.call("post", `${B}/deliveries/${ids[0]}/requeue`,
      { reason: "outbox integration requeue" });
    expect(requeue.status).toBe(200);
    const page = await admin.call("get", `${B}/deliveries?limit=200`);
    expect(page.status).toBe(200);
    const pageIds = (page.body.items as { id: string }[]).map((i) => i.id);
    for (const id of ids) expect(pageIds).toContain(id);

    // Full delete of a destination removes its outbox rows with it.
    const del = await admin.call("delete",
      `${B}/destinations/${slack}?reason=${encodeURIComponent("outbox integration delete")}`);
    expect(del.status).toBe(200);
    const gone = await db.query(
      `SELECT count(*)::int AS n FROM automation_event_outbox
        WHERE subject ->> 'destination_id' = $1`, [slack]);
    expect(gone.rows[0].n).toBe(0);
  });
});
