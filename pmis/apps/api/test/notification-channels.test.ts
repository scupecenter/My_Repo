import type { NestExpressApplication } from "@nestjs/platform-express";
import { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAdapters } from "../src/integrations/channels";
import { MockAdapter, type FetchLike } from "../src/notifications/channel-registry";
import { OutboundService } from "../src/integrations/outbound.service";
import { loggedIn, makeAdmin, makeUser, notificationSettingsLock, releaseNotificationSettingsLock, startApp, superDb, type Api } from "./helpers";

/**
 * N-063 (migration 4038, contract 0.15.4038): the messenger channels on the outbound engine. Everything is off by default; nothing is queued while the master switch or the
 * channel is off; the key is write-only; quiet time holds a delivery; retry and dead follow the channel settings.
 */
let app: NestExpressApplication;
let db: PgClient;
let settingsLock: PgClient;
let admin: Api;
const mock = new MockAdapter();
const wire: { url: string; body: string }[] = [];
const fakeFetch: FetchLike = (url, init) => {
  wire.push({ url, body: init.body });
  return Promise.resolve({ status: 200, json: () => Promise.resolve({ messages: [{ id: "wamid.test" }] }) });
};
const B = "/settings/integrations/outbound";
let seq = 0;

beforeAll(async () => {
  // Serialise with the other suites that switch the shared notification settings (see helpers):
  // this file turns alert grouping and the quiet summary on globally, and reads allow_personal.
  settingsLock = await notificationSettingsLock();
  app = await startApp();
  db = await superDb();
  admin = await loggedIn(app, await makeAdmin(db));
  app.get(OutboundService).useAdapters(createAdapters(fakeFetch, mock));
}, 600_000);   // waiting for the notification-settings lock can outlast the 120 s hook timeout
afterAll(async () => {
  await setMaster(false);
  await db.query(`UPDATE outbound_channels SET enabled = false`);
  await db.end();
  await app.close();
  await releaseNotificationSettingsLock(settingsLock);
});

const channel = async (key: string) => ((await admin.call("get", `${B}/channels`)).body.channels as Record<string, any>[]).find((c) => c.channel === key)!;
const putChannelRaw = async (key: string, over: Record<string, unknown> = {}) => {
  const c = await channel(key);
  return admin.call("put", `${B}/channels/${key}`, {
    reason: "test channel", enabled: c.enabled, sender: c.sender, templates: c.templates, max_attempts: c.max_attempts, backoff_minutes: c.backoff_minutes, ...over,
  });
};
/**
 * Test Connection gate (migration 999990): a real channel (not the mock) can
 * only be turned on after a successful test of the exact saved configuration.
 * Turning one on here therefore saves it OFF, runs the test while it is off,
 * then saves it ON with the identical configuration.
 */
const TEST_RECIPIENT: Record<string, string> = { whatsapp: "+218910000000", sms: "+218910000000", telegram: "123456789" };
const putChannel = async (key: string, over: Record<string, unknown> = {}) => {
  if (over.enabled !== true || key === "mock") return putChannelRaw(key, over);
  const off = await putChannelRaw(key, { ...over, enabled: false });
  if (off.status !== 200) return off;
  await admin.call("post", `${B}/channels/${key}/test-connection`, {
    reason: "test connection before enabling", to: TEST_RECIPIENT[key] ?? "+218910000000",
  });
  return putChannelRaw(key, over);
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
  const r = await db.query(`SELECT public.notify_one($1, $2, $3, NULL, '/tasks/1') AS id`, [userId, kind, title]);
  return r.rows[0].id as string;
}
const delivery = async (dest: string, nid?: string) =>
  (await db.query(`SELECT *, delivery_event AS event FROM automation_event_outbox WHERE delivery_queue = 'outbound' AND destination_id = $1 ${nid ? "AND notification_id = $2" : ""} ORDER BY created_at DESC LIMIT 1`, nid ? [dest, nid] : [dest])).rows[0] as Record<string, any> | undefined;
const archive = (id: string) => admin.call("post", `${B}/destinations/${id}/archive`, { reason: "test cleanup", archived: true });
/**
 * The suites run in parallel on one database and the queue is global: while this file has the master
 * switch and a channel on, a notice another suite raises is queued to this file's destination too, and
 * one processQueue() claims up to 10 due deliveries of every suite. So a test here counts only its own
 * message (its recipient and text) and drains until its own delivery lands, never the whole queue.
 */
async function drainUntil(done: () => Promise<boolean>): Promise<void> {
  for (let i = 0; i < 20; i++) {
    await app.get(OutboundService).processQueue();
    if (await done()) return;
  }
}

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
    const au = (await db.query(`SELECT before, after FROM audit_log WHERE action = 'outbound_channel_save' AND entity_id = 'telegram' ORDER BY at DESC LIMIT 1`)).rows[0];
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
      const mine = () => mock.sent.filter((s) => s.to === "mock-recipient-2" && s.text === `New task: Hello ${seq} /tasks/1`);
      const before = mine().length;
      await drainUntil(async () => (await delivery(dest, n))?.status === "sent");
      const done = await delivery(dest, n);
      expect(done).toMatchObject({ status: "sent", provider_message_id: expect.stringMatching(/^mock-/) });
      expect(mine()).toHaveLength(before + 1);
      expect(mine().at(-1)).toMatchObject({ to: "mock-recipient-2", text: `New task: Hello ${seq} /tasks/1` });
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
      await drainUntil(async () => (await delivery(dest, n))?.status === "sent");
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
      for (let i = 1; i <= 3; i++) {
        await drainUntil(async () => ((await delivery(retry, n))?.attempts ?? 0) >= i);
        const r = (await delivery(retry, n))!;
        expect(r.attempts).toBe(i);
        if (i < 3) {
          expect(r.status).toBe("queued");
          expect(r.last_error).toBe("HTTP 503");
          expect(new Date(r.next_attempt_at).getTime()).toBeGreaterThan(Date.now());
          await db.query(`UPDATE automation_event_outbox SET available_at = now() WHERE id = $1`, [r.id]);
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
      const testRow = async () => (await db.query(`SELECT *, delivery_event AS event FROM automation_event_outbox WHERE delivery_queue = 'outbound' AND destination_id = $1 AND event = 'test' ORDER BY created_at DESC LIMIT 1`, [dest])).rows[0] as Record<string, any> | undefined;
      await drainUntil(async () => (await testRow())?.status === "sent");
      expect(await testRow()).toMatchObject({ event: "test", status: "sent" });
      expect(mock.sent.filter((s) => s.to === "mock-recipient-4" && s.text === "Test message").at(-1)).toMatchObject({ to: "mock-recipient-4", text: "Test message" });
    } finally {
      await archive(dest);
      await putChannel("mock", { enabled: false });
      await setMaster(false);
    }
  });
});

describe("send to the recipient (contract 0.15.4039)", () => {
  const WA = { secret: "T".repeat(30), sender: "1234567890" };
  const mine = async (api: Api) => (await api.call("get", "/me/notification-prefs")).body;
  async function open(): Promise<void> {
    expect((await putChannel("whatsapp", { enabled: true, ...WA, to_recipient: true })).status).toBe(200);
    await setMaster(true);
  }
  async function close(): Promise<void> {
    await putChannel("whatsapp", { enabled: false, to_recipient: false });
    await setMaster(false);
  }
  const rows = async (nid: string) => (await db.query(`SELECT *, delivery_event AS event FROM automation_event_outbox WHERE delivery_queue = 'outbound' AND notification_id = $1 AND destination_id IS NULL`, [nid])).rows as Record<string, any>[];

  it("is off by default; only whatsapp and sms have the switch; the switch is audited", async () => {
    expect((await channel("whatsapp")).to_recipient).toBe(false);
    expect((await putChannel("telegram", { to_recipient: true })).status).toBe(422);
    expect((await putChannel("whatsapp", { to_recipient: true })).status).toBe(200);
    expect((await channel("whatsapp")).to_recipient).toBe(true);
    const au = await db.query(`SELECT 1 FROM audit_log WHERE action = 'outbound_channel_to_recipient' AND entity_id = 'whatsapp'`);
    expect(au.rowCount).toBeGreaterThan(0);
    await putChannel("whatsapp", { to_recipient: false });
  });

  it("nothing is queued while the switch, the channel or the master is off", async () => {
    const u = await makeUser(db, { status: "active" });
    expect(await rows(await notify(u.id, "Recipient off 1"))).toHaveLength(0);
    await putChannel("whatsapp", { enabled: true, ...WA, to_recipient: false });
    await setMaster(true);
    try {
      expect(await rows(await notify(u.id, "Recipient off 2"))).toHaveLength(0);
    } finally {
      await close();
    }
  });

  it("a person with a phone gets one delivery through the channel; the number is not in the queue row, the payload or any answer", async () => {
    const u = await makeUser(db, { status: "active" });
    const phone = (await db.query(`SELECT phone FROM users WHERE id = $1`, [u.id])).rows[0].phone as string;
    await open();
    try {
      const n = await notify(u.id, "Recipient on");
      const r = await rows(n);
      expect(r).toHaveLength(1);
      expect(r[0]).toMatchObject({ channel: "whatsapp", recipient_id: u.id, status: "queued" });
      expect(JSON.stringify(r[0]!.payload)).not.toContain(phone);
      wire.length = 0;
      await drainUntil(async () => (await rows(n))[0]?.status === "sent");
      expect((await rows(n))[0]).toMatchObject({ status: "sent", provider_message_id: "wamid.test" });
      const sent = wire.find((w) => w.body.includes("Recipient on"));
      expect(JSON.parse(sent!.body).to).toBe(phone.replace(/^\+/, ""));
      const list = JSON.stringify((await admin.call("get", `${B}/deliveries`)).body);
      expect(list).not.toContain(phone);
      expect(JSON.stringify((await admin.call("get", `${B}/channels`)).body)).not.toContain(phone);
      const au = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE after::text LIKE $1 OR before::text LIKE $1`, [`%${phone}%`]);
      expect(au.rows[0].n).toBe(0);
    } finally {
      await close();
    }
  });

  it("a person without a phone or who opted out get nothing; the opt-out is theirs and is returned", async () => {
    const none = await makeUser(db, { status: "active" });
    await db.query(`UPDATE users SET phone = NULL WHERE id = $1`, [none.id]);
    const out = await makeUser(db, { status: "active", assigned: true });
    const api = await loggedIn(app, out);
    await open();
    try {
      expect(await rows(await notify(none.id, "No phone"))).toHaveLength(0);
      expect((await mine(api)).recipient_channels).toEqual(["whatsapp"]);
      expect((await mine(api)).channel_optout).toEqual([]);
      expect((await api.call("put", "/me/notification-prefs", { channel_optout: ["webhook"] }, { "If-Match": `"${(await mine(api)).version}"` })).status).toBe(422);
      const put = await api.call("put", "/me/notification-prefs", { channel_optout: ["whatsapp"] }, { "If-Match": `"${(await mine(api)).version}"` });
      expect(put.status).toBe(200);
      expect(put.body.channel_optout).toEqual(["whatsapp"]);
      expect(await rows(await notify(out.id, "Opted out"))).toHaveLength(0);
      await api.call("put", "/me/notification-prefs", { channel_optout: [] }, { "If-Match": `"${(await mine(api)).version}"` });
      expect(await rows(await notify(out.id, "Opted back in"))).toHaveLength(1);
    } finally {
      await close();
    }
  });

  it("quiet time holds it, an opt-out made after queuing stops it, and switching the channel off stops it", async () => {
    const u = await makeUser(db, { status: "active" });
    const v = await makeUser(db, { status: "active" });
    await open();
    try {
      await db.query(`INSERT INTO notification_user_prefs (user_id, snooze_until) VALUES ($1, now() + interval '1 hour')`, [u.id]);
      const n = await notify(u.id, "Recipient quiet");
      const m = await notify(v.id, "Recipient late opt-out");
      await db.query(`INSERT INTO notification_user_prefs (user_id, channel_optout) VALUES ($1, ARRAY['whatsapp'])`, [v.id]);
      await app.get(OutboundService).processQueue();
      expect((await rows(n))[0]).toMatchObject({ status: "queued", attempts: 0 });
      expect((await rows(n))[0]!.held_since).not.toBeNull();
      expect((await rows(m))[0]).toMatchObject({ status: "queued", attempts: 0 });
      await putChannel("whatsapp", { to_recipient: false });
      await db.query(`UPDATE notification_user_prefs SET snooze_until = NULL WHERE user_id = $1`, [u.id]);
      await app.get(OutboundService).processQueue();
      expect((await rows(n))[0]).toMatchObject({ status: "queued", attempts: 0 });
    } finally {
      await close();
    }
  });
});
describe("quiet-time summary and channel digest (contract 0.15.9652, one store 4038/4039/9651)", () => {
  const WA = { secret: "T".repeat(30), sender: "1234567890" };
  const qs = async (over: Record<string, unknown>) => {
    const g = await admin.call("get", "/admin/notification-quiet-summary");
    return admin.call("put", "/admin/notification-quiet-summary", { reason: "test switch", ...over }, { "If-Match": `"${g.body.version}"` });
  };
  const tick = async () => {
    await db.query("SELECT set_config('app.job_name', 'notification_policy', false)");
    try { return (await db.query("SELECT notif_quiet_tick() AS n")).rows[0].n as number; }
    finally { await db.query("SELECT set_config('app.job_name', '', false)"); }
  };
  const mineRows = async (uid: string) => (await db.query(`SELECT n.kind, n.title, n.body, n.link FROM notifications n WHERE n.user_id = $1 AND n.kind = 'quiet_summary'`, [uid])).rows as Record<string, any>[];
  const dRows = async (uid: string) => (await db.query(`SELECT status, delivery_event AS event, last_error FROM automation_event_outbox WHERE delivery_queue = 'outbound' AND recipient_id = $1 AND destination_id IS NULL ORDER BY created_at`, [uid])).rows as Record<string, any>[];

  it("is off by default, System Admin only, audited; then merges 2 or more held messages into one summary once quiet time has ended, never a mandatory kind", async () => {
    const user = await loggedIn(app, await makeUser(db, { status: "active" }));
    expect((await user.call("get", "/admin/notification-quiet-summary")).status).toBe(403);
    const g = (await admin.call("get", "/admin/notification-quiet-summary")).body;
    expect([g.quiet_summary, g.channel_digest]).toEqual([false, false]);
    expect((await admin.call("put", "/admin/notification-quiet-summary", { quiet_summary: true }, { "If-Match": `"${g.version}"` })).status).toBe(422);   // a reason is required
    const u = await makeUser(db, { status: "active" });
    const single = await makeUser(db, { status: "active" });
    try {
      expect((await putChannel("whatsapp", { enabled: true, ...WA, to_recipient: true })).status).toBe(200);
      const m = await admin.call("get", B);
      if (m.body.enabled !== true) await admin.call("put", `${B}/enabled`, { reason: "test master", enabled: true }, { "If-Match": `"${m.body.version}"` });
      await db.query(`INSERT INTO notification_user_prefs (user_id, snooze_until) VALUES ($1, now() + interval '1 hour'), ($2, now() + interval '1 hour')`, [u.id, single.id]);
      await notify(u.id, "one"); await notify(u.id, "two"); await notify(u.id, "three", "task_rejected");
      await notify(single.id, "alone");
      await app.get(OutboundService).processQueue();                                               // quiet: all held
      expect((await dRows(u.id)).length).toBe(3);
      await tick();                                                                                  // switch off: nothing for u (tick counts every user)
      expect(await mineRows(u.id)).toHaveLength(0);
      await db.query(`UPDATE notification_user_prefs SET snooze_until = NULL WHERE user_id IN ($1, $2)`, [u.id, single.id]);
      expect((await qs({ quiet_summary: true })).status).toBe(200);
      expect(await tick()).toBeGreaterThanOrEqual(1);                                               // u merged (tick counts every user in the shared suite db)
      const s = await mineRows(u.id);
      expect(s).toHaveLength(1);
      expect(s[0]).toMatchObject({ link: "/notifications" });
      expect(s[0]!.title).toBe("While you were away: 3");
      const d = await dRows(u.id);
      expect(d.filter((x) => x.status === "blocked").map((x) => x.event).sort()).toEqual(["task_assigned", "task_assigned", "task_rejected"]);
      expect(d.filter((x) => x.event === "quiet_summary" && x.status === "queued")).toHaveLength(1);   // the summary goes out once on the channel
      expect(await mineRows(single.id)).toHaveLength(0);
      await tick();                                                                                  // once: no second summary for u
      expect(await mineRows(u.id)).toHaveLength(1);
      expect((await qs({ quiet_summary: false })).status).toBe(200);
      expect((await db.query(`SELECT 1 FROM audit_log WHERE action = 'notification_quiet_summary_update'`)).rowCount).toBeGreaterThan(0);
    } finally {
      await putChannel("whatsapp", { enabled: false, to_recipient: false });
      const m2 = await admin.call("get", B);
      if (m2.body.enabled === true) await admin.call("put", `${B}/enabled`, { reason: "test master", enabled: false }, { "If-Match": `"${m2.body.version}"` });
    }
  });

  it("the channel digest sends the daily digest notice to the person's own channel once, only when switched on", async () => {
    const u = await makeUser(db, { status: "active" });
    try {
      expect((await putChannel("whatsapp", { enabled: true, ...WA, to_recipient: true })).status).toBe(200);
      const m = await admin.call("get", B);
      if (m.body.enabled !== true) await admin.call("put", `${B}/enabled`, { reason: "test master", enabled: true }, { "If-Match": `"${m.body.version}"` });
      const n = await notify(u.id, "Daily digest for 2031-01-01", "daily_digest");
      expect((await dRows(u.id)).length).toBe(0);                                                    // digest kinds are not sent by the trigger
      await tick();                                                                                  // switch off: nothing for u
      expect((await dRows(u.id)).length).toBe(0);
      expect((await qs({ channel_digest: true, channel_digest_hour: 0, channel_digest_channels: ["whatsapp", "sms"] })).status).toBe(200);
      expect(await tick()).toBeGreaterThanOrEqual(1);                                                // tick counts every user in the shared suite db
      await tick();
      expect((await dRows(u.id)).filter((x) => x.event === "daily_digest")).toHaveLength(1);         // own digest sent once
      expect((await dRows(u.id))[0]).toMatchObject({ event: "daily_digest", status: "queued" });
      void n;
    } finally {
      await qs({ channel_digest: false });
      await putChannel("whatsapp", { enabled: false, to_recipient: false });
      const m2 = await admin.call("get", B);
      if (m2.body.enabled === true) await admin.call("put", `${B}/enabled`, { reason: "test master", enabled: false }, { "If-Match": `"${m2.body.version}"` });
    }
  });

  it("the summary also covers a person with no channel: 2 or more unread bell notices that came in during quiet time, once, never a mandatory kind, originals untouched", async () => {
    const u = await makeUser(db, { status: "active" });
    const ago = async (kind: string, hours: number) => {
      const r = await db.query(`INSERT INTO notifications (user_id, channel, kind, title, link) VALUES ($1, 'in_app', $2, 'held ' || gen_random_uuid()::text, '/x/' || gen_random_uuid()::text) RETURNING id`, [u.id, kind]);
      await db.query(`UPDATE notifications SET created_at = now() - $2 * interval '1 hour' WHERE id = $1`, [r.rows[0].id, hours]);
      return r.rows[0].id as string;
    };
    try {
      expect((await qs({ quiet_summary: true })).status).toBe(200);
      await db.query(`INSERT INTO notification_user_prefs (user_id, snooze_until) VALUES ($1, now() - interval '1 hour')`, [u.id]);   // the snooze ended an hour ago
      const a = await ago("task_assigned", 3);
      await ago("task_rejected", 3);
      await ago("security_alert", 3);                                                                // mandatory: never counted
      await ago("task_assigned", 0.5);                                                               // after quiet time ended: not counted
      expect(await tick()).toBeGreaterThanOrEqual(1);                                                // tick counts every user in the shared suite db
      const s = await mineRows(u.id);
      expect(s).toHaveLength(1);
      expect(s[0]!.title).toBe("While you were away: 2");
      expect(s[0]).toMatchObject({ link: "/notifications" });
      expect((await db.query(`SELECT read_at FROM notifications WHERE id = $1`, [a])).rows[0].read_at).toBeNull();
      await tick();                                                                                  // once: no second summary for u
      expect(await mineRows(u.id)).toHaveLength(1);
    } finally {
      await qs({ quiet_summary: false });
    }
  });
});

describe("personal digest schedule and escalation steps (migration 9652)", () => {
  it("digest hour/weekday are personal, null means the organisation policy, and due-for honours them", async () => {
    // Assigned: an active account with no assignment is pending_assignment and the session guard
    // 403s every personal-prefs call (the GET error body reads as digest null, masking it).
    const u = await makeUser(db, { status: "active", assigned: true });
    const api = await loggedIn(app, u);
    const mine = async () => (await api.call("get", "/me/notification-prefs")).body;
    expect([(await mine()).digest_hour ?? null, (await mine()).digest_weekday ?? null]).toEqual([null, null]);  // absent on the wire = null (organisation policy)
    // Under the notification-settings lock no parallel suite can switch allow_personal off
    // (notification-personal.test.ts holds the same lock while it does); state it explicitly so a
    // crashed suite that left it off cannot 403 this PUT either.
    await db.query(`INSERT INTO settings (key, value, description, updated_at) VALUES ('notifications.personal', '{"version": 0, "allow_personal": true}'::jsonb, 'test', now()) ON CONFLICT (key) DO UPDATE SET value = settings.value || '{"allow_personal": true}'::jsonb`);
    const put = await api.call("put", "/me/notification-prefs", { digest_hour: 9, digest_weekday: 2, channel_optout: ["telegram"] }, { "If-Match": `"${(await mine()).version}"` });
    expect(put.status).toBe(200);
    expect([put.body.digest_hour, put.body.digest_weekday, put.body.channel_optout]).toEqual([9, 2, ["telegram"]]);
    const due = async (kind: string, at: string) =>
      (await db.query(`SELECT notif_digest_due_for($1, $2, $3::timestamptz) AS o`, [u.id, kind, at])).rows[0].o as boolean;
    // 2026-12-15 is a Tuesday (dow 2); personal hour 9, weekday 2, org timezone Africa/Tripoli (UTC+2)
    expect(await due("weekly", "2026-12-15T08:00:00Z")).toBe(true);
    expect(await due("weekly", "2026-12-15T06:00:00Z")).toBe(false);
    expect(await due("weekly", "2026-12-16T08:00:00Z")).toBe(false);
    expect(await due("daily", "2026-12-16T08:00:00Z")).toBe(true);
    const clear = await api.call("put", "/me/notification-prefs", { digest_hour: null, digest_weekday: null, channel_optout: [] }, { "If-Match": `"${(await mine()).version}"` });
    expect([clear.body.digest_hour ?? null, clear.body.digest_weekday ?? null]).toEqual([null, null]);
  });

  it("escalation steps default to in-app only with quiet hours not respected, and store the full per-step settings", async () => {
    const g = (await admin.call("get", "/admin/notification-escalation")).body;
    const put = async (steps: unknown[]) => {
      const cur = (await admin.call("get", "/admin/notification-escalation")).body;
      return admin.call("put", "/admin/notification-escalation", { steps, reason: "test escalation" }, { "If-Match": `"${cur.version}"` });
    };
    try {
      const plain = await put([{ kind: "task_assigned", after_hours: 24, to_manager: true, max_steps: 2 }]);
      expect(plain.status).toBe(200);
      expect(plain.body.steps[0]).toMatchObject({ channels: ["in_app"], method: "in_app_only", respect_quiet_hours: false, quiet_hours_action: "defer" });
      const full = await put([{ kind: "task_assigned", after_hours: 24, to_manager: true, max_steps: 2, channels: ["in_app", "whatsapp", "sms"], method: "in_app_and_channels", respect_quiet_hours: true, quiet_hours_action: "in_app_only" }]);
      expect(full.status).toBe(200);
      expect(full.body.steps[0]).toMatchObject({ channels: ["in_app", "whatsapp", "sms"], method: "in_app_and_channels", respect_quiet_hours: true, quiet_hours_action: "in_app_only" });
      expect((await put([{ kind: "task_assigned", after_hours: 24, method: "shout" }])).status).toBe(422);
      expect((await put([{ kind: "task_assigned", after_hours: 24, channels: ["carrier_pigeon"] }])).status).toBe(422);
    } finally {
      await put(g.steps);
    }
  });
});

describe("channel-failure feed settings (contract 0.15.9652, setting of 4038)", () => {
  it("is off by default, System Admin only, audited, and stores the complete settings", async () => {
    const user = await loggedIn(app, await makeUser(db));
    expect((await user.call("get", "/admin/notification-channel-failure")).status).toBe(403);
    const g = (await admin.call("get", "/admin/notification-channel-failure")).body;
    expect(g).toMatchObject({ enabled: false, escalate_after_dead: 1, notify_system_admins: true, automation_event: true });
    expect((await admin.call("put", "/admin/notification-channel-failure", { enabled: true }, { "If-Match": `"${g.version}"` })).status).toBe(422); // a reason is required
    try {
      const on = await admin.call("put", "/admin/notification-channel-failure",
        { enabled: true, escalate_after_dead: 3, notify_system_admins: false, automation_event: true, reason: "test feed" },
        { "If-Match": `"${g.version}"` });
      expect(on.status).toBe(200);
      expect(on.body).toMatchObject({ enabled: true, escalate_after_dead: 3, notify_system_admins: false, automation_event: true, version: g.version + 1 });
      expect((await db.query(`SELECT 1 FROM audit_log WHERE action = 'notification_channel_failure_update'`)).rowCount).toBeGreaterThan(0);
      const stale = await admin.call("put", "/admin/notification-channel-failure", { enabled: false, reason: "stale" }, { "If-Match": `"${g.version}"` });
      expect(stale.status).toBe(412);
    } finally {
      const cur = (await admin.call("get", "/admin/notification-channel-failure")).body;
      await admin.call("put", "/admin/notification-channel-failure",
        { enabled: false, escalate_after_dead: 1, notify_system_admins: true, automation_event: true, reason: "restore defaults" },
        { "If-Match": `"${cur.version}"` });
    }
  });
});

describe("alert dedupe/grouping (contract 0.15.9688, central notifications path)", () => {
  it("is off by default, System Admin only, audited; when on it groups a read repeat but never urgent or escalation", async () => {
    const user = await loggedIn(app, await makeUser(db));
    expect((await user.call("get", "/admin/notification-alert-dedupe")).status).toBe(403);
    const g = (await admin.call("get", "/admin/notification-alert-dedupe")).body;
    expect(g).toMatchObject({ enabled: false, window_minutes: 60, grouping_keys: ["kind", "title", "link"], urgent_bypass: true });
    expect(g.metrics.lost_escalation).toBe(0);
    expect((await admin.call("put", "/admin/notification-alert-dedupe", { enabled: true }, { "If-Match": `"${g.version}"` })).status).toBe(422); // a reason is required
    expect((await admin.call("put", "/admin/notification-alert-dedupe", { urgent_bypass: false, reason: "test bypass" }, { "If-Match": `"${g.version}"` })).status).toBe(422); // urgent/escalation always bypass
    const u = await makeUser(db, { status: "active" });
    const tag = Math.random().toString(36).slice(2);
    const insert = async (kind: string, title: string, link: string) => {
      const r = await db.query(`INSERT INTO notifications (user_id, channel, kind, title, link) VALUES ($1, 'in_app', $2, $3, $4) RETURNING id`, [u.id, kind, title, link]);
      return (r.rows[0]?.id as string | undefined) ?? null;
    };
    const read = async (id: string) => { await db.query(`UPDATE notifications SET read_at = now() WHERE id = $1`, [id]); };
    try {
      const on = await admin.call("put", "/admin/notification-alert-dedupe",
        { enabled: true, window_minutes: 60, grouping_keys: ["kind", "title", "link"], urgent_bypass: true, reason: "test grouping" },
        { "If-Match": `"${g.version}"` });
      expect(on.status).toBe(200);
      const first = await insert("task_assigned", `Site down ${tag}`, `/sites/${tag}`);
      expect(first).not.toBeNull();
      await read(first!); // read: the 0583 exact-unread dedupe no longer applies, grouping still does
      expect(await insert("task_assigned", `Site down ${tag}`, `/sites/${tag}`)).toBeNull();
      expect((await db.query(`SELECT 1 FROM notification_decisions WHERE user_id = $1 AND reason = 'duplicate_grouped'`, [u.id])).rowCount).toBe(1);
      const changed = await insert("task_assigned", `Site up ${tag}`, `/sites/${tag}`); // a state change is delivered
      expect(changed).not.toBeNull();
      await read(changed!);
      const urgent1 = await insert("security_alert", `Urgent ${tag}`, `/sites/${tag}`);
      const urgent2 = await insert("security_alert", `Urgent ${tag}`, `/sites/${tag}`);
      expect([urgent1, urgent2]).not.toContain(null); // mandatory/urgent always bypasses
      const esc1 = await insert("escalation_notice", `Escalated ${tag}`, `/sites/${tag}`);
      await read(esc1!);
      const esc2 = await insert("escalation_notice", `Escalated ${tag}`, `/sites/${tag}`);
      expect([esc1, esc2]).not.toContain(null); // required escalation is never grouped away
      const after = (await admin.call("get", "/admin/notification-alert-dedupe")).body;
      expect(after.metrics.grouped).toBeGreaterThanOrEqual(1);
      expect(after.metrics.escalation_grouped).toBe(0);
      expect(after.metrics.lost_escalation).toBe(0);
      expect((await db.query(`SELECT 1 FROM audit_log WHERE action = 'notification_alert_dedupe_update'`)).rowCount).toBeGreaterThan(0);
    } finally {
      const cur = (await admin.call("get", "/admin/notification-alert-dedupe")).body;
      await admin.call("put", "/admin/notification-alert-dedupe",
        { enabled: false, window_minutes: 60, grouping_keys: ["kind", "title", "link"], urgent_bypass: true, reason: "restore defaults" },
        { "If-Match": `"${cur.version}"` });
    }
  });
});

describe("Test Connection gate before enabling (migration 999990)", () => {
  const TG = { secret: "123456789:AAEhBP0av28TESTtokenTESTtokenTESTtoken0", sender: "" };

  it("enabling without a successful test is refused and the channel stays off", async () => {
    await putChannelRaw("telegram", { enabled: false, ...TG });
    const r = await putChannelRaw("telegram", { enabled: true });
    expect(r.status).toBe(422);
    expect((await channel("telegram")).enabled).toBe(false);
  });

  it("the test runs while the channel is off, is audited without the secret, then enabling works", async () => {
    await putChannelRaw("telegram", { enabled: false, ...TG });
    const t = await admin.call("post", `${B}/channels/telegram/test-connection`, {
      reason: "activation test", to: "123456789",
    });
    expect(t.status).toBe(200);
    expect(t.body.ok).toBe(true);
    expect(JSON.stringify(t.body)).not.toContain(TG.secret);
    const c = await channel("telegram");
    expect(c.enabled).toBe(false);
    expect(c.last_test_status).toBe("ok");
    expect(c.last_test_at).toBeTruthy();
    expect(c.test_fresh).toBe(true);
    const au = (await db.query(
      `SELECT before, after FROM audit_log WHERE action = 'outbound_channel_test' AND entity_id = 'telegram' ORDER BY at DESC LIMIT 1`)).rows[0];
    expect(au).toBeTruthy();
    expect(JSON.stringify(au)).not.toContain(TG.secret);
    expect(JSON.stringify(au)).not.toContain("123456789");
    expect((await putChannelRaw("telegram", { enabled: true })).status).toBe(200);
    expect((await channel("telegram")).enabled).toBe(true);
    await putChannelRaw("telegram", { enabled: false });
  });

  it("any configuration change after the test invalidates it until a fresh test passes", async () => {
    await putChannelRaw("telegram", { enabled: false, ...TG });
    const t = await admin.call("post", `${B}/channels/telegram/test-connection`, {
      reason: "activation test", to: "123456789",
    });
    expect(t.body.ok).toBe(true);
    // Change the sealed secret: the recorded success no longer matches.
    await putChannelRaw("telegram", { enabled: false, secret: "123456789:AAEhBP0av28OTHERtokenOTHERtokenOTHERtok1" });
    expect((await channel("telegram")).test_fresh).toBe(false);
    expect((await putChannelRaw("telegram", { enabled: true })).status).toBe(422);
    expect((await channel("telegram")).enabled).toBe(false);
    const t2 = await admin.call("post", `${B}/channels/telegram/test-connection`, {
      reason: "activation test again", to: "123456789",
    });
    expect(t2.body.ok).toBe(true);
    expect((await putChannelRaw("telegram", { enabled: true })).status).toBe(200);
    await putChannelRaw("telegram", { enabled: false, clear_key: true });
  });

  it("a stale success (older than 24 hours) does not enable", async () => {
    await putChannelRaw("telegram", { enabled: false, ...TG });
    const t = await admin.call("post", `${B}/channels/telegram/test-connection`, {
      reason: "activation test", to: "123456789",
    });
    expect(t.body.ok).toBe(true);
    await db.query(`UPDATE outbound_channels SET last_test_at = now() - interval '25 hours' WHERE channel = 'telegram'`);
    expect((await putChannelRaw("telegram", { enabled: true })).status).toBe(422);
    expect((await channel("telegram")).enabled).toBe(false);
    await putChannelRaw("telegram", { enabled: false, clear_key: true });
  });

  it("a failed test is recorded and does not enable", async () => {
    await putChannelRaw("whatsapp", { enabled: false, sender: "1234567890", clear_key: true });
    const t = await admin.call("post", `${B}/channels/whatsapp/test-connection`, {
      reason: "activation test", to: "+218910000000",
    });
    expect(t.status).toBe(200);
    expect(t.body.ok).toBe(false);
    expect((await channel("whatsapp")).last_test_status).toBe("failed");
    expect((await putChannelRaw("whatsapp", { enabled: true })).status).toBe(422);
    expect((await channel("whatsapp")).enabled).toBe(false);
  });
});
