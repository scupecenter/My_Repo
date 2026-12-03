import type { NestExpressApplication } from "@nestjs/platform-express";
import { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MockAdapter, createAdapters } from "../src/integrations/channels";
import { OutboundService } from "../src/integrations/outbound.service";
import { loggedIn, makeAdmin, makeUser, startApp, superDb, type Api } from "./helpers";

/**
 * N-063 (migration 1660, contract 0.15.1660): the messenger channels on the outbound engine. Everything is off by default; nothing is queued while the master switch or the
 * channel is off; the key is write-only; quiet time holds a delivery; retry and dead follow the channel settings.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Api;
const mock = new MockAdapter();
const B = "/settings/integrations/outbound";
let seq = 0;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await loggedIn(app, await makeAdmin(db));
  app.get(OutboundService).useAdapters(createAdapters(undefined, mock));
});
afterAll(async () => {
  await setMaster(false);
  await db.query(`UPDATE outbound_channels SET enabled = false`);
  await db.end();
  await app.close();
});

const channel = async (key: string) => ((await admin.call("get", `${B}/channels`)).body.channels as Record<string, any>[]).find((c) => c.channel === key)!;
const putChannel = async (key: string, over: Record<string, unknown> = {}) => {
  const c = await channel(key);
  return admin.call("put", `${B}/channels/${key}`, {
    reason: "test channel", enabled: c.enabled, sender: c.sender, templates: c.templates, max_attempts: c.max_attempts, backoff_minutes: c.backoff_minutes, ...over,
  });
};
async function setMaster(on: boolean): Promise<void> {
  const g = await admin.call("get", B);
  if (g.body.enabled === on) return;
  const r = await admin.call("put", `${B}/enabled`, { reason: "test master", enabled: on }, { "If-Match": `"${g.body.version}"` });
  expect(r.status).toBe(200);
}
async function mockDest(target = "mock-recipient-1", events = ["task_assigned"]): Promise<string> {
  const r = await admin.call("post", `${B}/destinations`, { kind: "mock", label: `Mock ${++seq}`, target, events, active: true, reason: "test destination" });
  expect(r.status).toBe(201);
  return (r.body.destinations as { id: string; label: string }[]).find((d) => d.label === `Mock ${seq}`)!.id;
}
async function notify(userId: string, title: string, kind = "task_assigned"): Promise<string> {
  const r = await db.query(`INSERT INTO notifications (user_id, channel, kind, title, link) VALUES ($1, 'in_app', $2, $3, '/tasks/1') RETURNING id`, [userId, kind, title]);
  return r.rows[0].id as string;
}
const delivery = async (dest: string, nid?: string) =>
  (await db.query(`SELECT * FROM outbound_deliveries WHERE destination_id = $1 ${nid ? "AND notification_id = $2" : ""} ORDER BY created_at DESC LIMIT 1`, nid ? [dest, nid] : [dest])).rows[0] as Record<string, any> | undefined;
const archive = (id: string) => admin.call("post", `${B}/destinations/${id}/archive`, { reason: "test cleanup", archived: true });

describe("defaults and validation", () => {
  it("every channel is off with no key, the master switch is off, and only an admin may read it", async () => {
    const g = await admin.call("get", `${B}/channels`);
    expect(g.status).toBe(200);
    expect(g.body.channels.map((c: { channel: string }) => c.channel)).toEqual(["whatsapp", "sms", "telegram", "mock"]);
    for (const c of g.body.channels) expect([c.enabled, c.has_key]).toEqual([false, false]);
    const user = await loggedIn(app, await makeUser(db, { status: "active" }));
    expect((await user.call("get", `${B}/channels`)).status).toBe(403);
    expect((await user.call("put", `${B}/channels/mock`, { reason: "nope", enabled: true, sender: "", templates: {}, max_attempts: 3, backoff_minutes: [1] })).status).toBe(403);
  });

  it("turning a channel on needs its key and sender; keys, templates and numbers are checked", async () => {
    expect((await putChannel("telegram", { enabled: true })).status).toBe(422);
    expect((await putChannel("whatsapp", { enabled: true, secret: "T".repeat(30) })).status).toBe(422);
    expect((await putChannel("telegram", { secret: "not a token" })).status).toBe(422);
    expect((await putChannel("mock", { templates: { default: "Hello {name}" } })).status).toBe(422);
    expect((await putChannel("mock", { templates: { not_a_kind: "x" } })).status).toBe(422);
    expect((await putChannel("mock", { max_attempts: 9 })).status).toBe(422);
    expect((await putChannel("mock", { reason: "x" })).status).toBe(422);
    const d = { label: "Bad", events: ["task_assigned"], reason: "test destination" };
    expect((await admin.call("post", `${B}/destinations`, { ...d, kind: "sms", target: "0910000000" })).status).toBe(422);
    expect((await admin.call("post", `${B}/destinations`, { ...d, kind: "telegram", target: "x" })).status).toBe(422);
  });

  it("the key is encrypted, never returned, and never in the audit row; it can be removed", async () => {
    const token = "123456789:AAEhBP0av28TESTtokenTESTtokenTESTtoken0";
    const r = await putChannel("telegram", { secret: token });
    expect(r.status).toBe(200);
    expect(JSON.stringify(r.body)).not.toContain(token);
    expect((await channel("telegram")).has_key).toBe(true);
    const row = (await db.query(`SELECT secret_enc FROM outbound_channels WHERE channel = 'telegram'`)).rows[0];
    expect(row.secret_enc.startsWith("v1:")).toBe(true);
    expect(row.secret_enc).not.toContain(token);
    const au = (await db.query(`SELECT before, after FROM audit_log WHERE action = 'outbound_channel_save' AND entity_id = 'telegram' ORDER BY id DESC LIMIT 1`)).rows[0];
    expect(JSON.stringify(au)).not.toContain(token);
    expect(JSON.stringify(au)).not.toContain("secret_enc");
    expect((await putChannel("telegram", { clear_key: true })).status).toBe(200);
    expect((await channel("telegram")).has_key).toBe(false);
  });
});

describe("the queue", () => {
  it("nothing is queued while the master switch or the channel is off", async () => {
    const dest = await mockDest();
    const u = await makeUser(db, { status: "active" });
    try {
      await putChannel("mock", { enabled: false });
      await setMaster(true);
      const n1 = await notify(u.id, `Off channel ${seq}`);
      expect(await delivery(dest, n1)).toBeUndefined();
      await putChannel("mock", { enabled: true });
      await setMaster(false);
      const n2 = await notify(u.id, `Off master ${seq}`);
      expect(await delivery(dest, n2)).toBeUndefined();
    } finally {
      await archive(dest);
      await putChannel("mock", { enabled: false });
      await setMaster(false);
    }
  });

  it("with both on a notice is queued for the person, built from the template, sent through the adapter and logged with the provider id", async () => {
    const dest = await mockDest("mock-recipient-2");
    const u = await makeUser(db, { status: "active" });
    try {
      expect((await putChannel("mock", { enabled: true, templates: { task_assigned: "New task: {title} {link}" } })).status).toBe(200);
      await setMaster(true);
      const n = await notify(u.id, `Hello ${seq}`);
      const q = await delivery(dest, n);
      expect(q).toMatchObject({ status: "queued", channel: "mock", recipient_id: u.id });
      expect(JSON.stringify(q!.payload)).not.toContain(u.id);
      const before = mock.sent.length;
      const pq = await app.get(OutboundService).processQueue();
      const done = await delivery(dest, n);
      let probe = "";
      if (done?.status !== "sent") {
        await db.query("BEGIN");
        probe = await db.query("SELECT count(*) AS c FROM outbound_claim_channels(10)").then((r) => `claim ok ${r.rows[0].c}`, (e: Error) => `claim ERR ${e.message}`);
        await db.query("ROLLBACK");
      }
      expect(done, JSON.stringify({ pq, probe, mock: mock.sent.length - before, a: done?.attempts, e: done?.last_error }) + JSON.stringify({ a: done?.attempts, e: done?.last_error, h: done?.held_since, n: done?.next_attempt_at })).toMatchObject({ status: "sent", provider_message_id: expect.stringMatching(/^mock-/) });
      expect(mock.sent.length).toBe(before + 1);
      expect(mock.sent.at(-1)).toMatchObject({ to: "mock-recipient-2", text: `New task: Hello ${seq} /tasks/1` });
      const st = await channel("mock");
      expect(st.sent_24h).toBeGreaterThan(0);
    } finally {
      await archive(dest);
      await putChannel("mock", { enabled: false });
      await setMaster(false);
    }
  });

  it("quiet time holds the message until it ends", async () => {
    const dest = await mockDest("mock-recipient-3");
    const u = await makeUser(db, { status: "active" });
    try {
      await putChannel("mock", { enabled: true });
      await setMaster(true);
      await db.query(`INSERT INTO notification_user_prefs (user_id, snooze_until) VALUES ($1, now() + interval '1 hour')`, [u.id]);
      const n = await notify(u.id, `Quiet ${seq}`);
      await app.get(OutboundService).processQueue();
      expect(await delivery(dest, n)).toMatchObject({ status: "queued", attempts: 0 });
      expect((await delivery(dest, n))!.held_since).not.toBeNull();
      expect((await channel("mock")).held).toBeGreaterThan(0);
      await db.query(`UPDATE notification_user_prefs SET snooze_until = NULL WHERE user_id = $1`, [u.id]);
      await app.get(OutboundService).processQueue();
      expect(await delivery(dest, n)).toMatchObject({ status: "sent" });
    } finally {
      await archive(dest);
      await putChannel("mock", { enabled: false });
      await setMaster(false);
    }
  });

  it("a temporary failure follows the backoff and ends dead when the attempts are used; a permanent one ends dead at once; a dead one is put back by an admin", async () => {
    const retry = await mockDest("fail-retry-1");
    const dead = await mockDest("fail-dead-1");
    const u = await makeUser(db, { status: "active" });
    try {
      await putChannel("mock", { enabled: true, max_attempts: 3, backoff_minutes: [1, 5, 30] });
      await setMaster(true);
      const n = await notify(u.id, `Failing ${seq}`);
      const svc = app.get(OutboundService);
      for (let i = 1; i <= 3; i++) {
        await svc.processQueue();
        const r = (await delivery(retry, n))!;
        expect(r.attempts).toBe(i);
        if (i < 3) {
          expect(r.status).toBe("queued");
          expect(r.last_error).toBe("HTTP 503");
          expect(new Date(r.next_attempt_at).getTime()).toBeGreaterThan(Date.now());
          await db.query(`UPDATE outbound_deliveries SET next_attempt_at = now() WHERE id = $1`, [r.id]);
        }
      }
      const r3 = (await delivery(retry, n))!;
      expect(r3.status).toBe("dead");
      const d1 = (await delivery(dead, n))!;
      expect(d1).toMatchObject({ status: "dead", attempts: 1, last_error: "HTTP 400" });
      expect((await admin.call("post", `${B}/deliveries/${d1.id}/requeue`, { reason: "x" })).status).toBe(422);
      const rq = await admin.call("post", `${B}/deliveries/${d1.id}/requeue`, { reason: "test requeue" });
      expect(rq.status).toBe(200);
      expect(await delivery(dead, n)).toMatchObject({ status: "queued", attempts: 0 });
      expect((await admin.call("post", `${B}/deliveries/${d1.id}/requeue`, { reason: "test again" })).status).toBe(409);
    } finally {
      await archive(retry);
      await archive(dead);
      await putChannel("mock", { enabled: false });
      await setMaster(false);
    }
  });

  it("the test message goes through the real queue and is refused while the channel is off", async () => {
    const dest = await mockDest("mock-recipient-4");
    try {
      expect((await admin.call("post", `${B}/destinations/${dest}/test`, { reason: "test message" })).status).toBe(422);
      await putChannel("mock", { enabled: true });
      await setMaster(true);
      const r = await admin.call("post", `${B}/destinations/${dest}/test`, { reason: "test message" });
      expect(r.status).toBe(200);
      await app.get(OutboundService).processQueue();
      expect(await delivery(dest)).toMatchObject({ event: "test", status: "sent" });
      expect(mock.sent.at(-1)).toMatchObject({ to: "mock-recipient-4", text: "Test message" });
    } finally {
      await archive(dest);
      await putChannel("mock", { enabled: false });
      await setMaster(false);
    }
  });
});
