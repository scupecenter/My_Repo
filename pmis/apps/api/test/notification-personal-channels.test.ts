import type { NestExpressApplication } from "@nestjs/platform-express";
import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loggedIn, makeUser, notificationSettingsLock, releaseNotificationSettingsLock, startApp, superDb, type Api } from "./helpers";

/**
 * Migration 9651 (contract 0.15.9651): the personal per-type choice covers every channel
 * (in_app, email, sms, whatsapp, telegram, web_push, webhook, chat, custom_*), not only the
 * bell and e-mail. A mandatory type is never stored; quiet hours and digest are untouched.
 */
let app: NestExpressApplication;
let db: PgClient;
let settingsLock: PgClient;
let api: Api;
let userId: string;

const mine = async () => (await api.call("get", "/me/notification-prefs")).body;
const put = async (types: Record<string, Record<string, boolean>>) =>
  api.call("put", "/me/notification-prefs", { types }, { "If-Match": `"${(await mine()).version}"` });
const channelOn = async (user: string, kind: string, channel: string): Promise<boolean> =>
  (await db.query("SELECT public.notif_personal_channel_on($1, $2, $3) AS on", [user, kind, channel])).rows[0].on as boolean;

beforeAll(async () => {
  // Serialise with the suites that switch the shared notification settings (see helpers): while
  // notification-personal.test.ts has allow_personal off, every PUT below would 403.
  settingsLock = await notificationSettingsLock();
  app = await startApp();
  db = await superDb();
  await db.query(`INSERT INTO settings (key, value, description, updated_at) VALUES ('notifications.personal', '{"version": 0, "allow_personal": true}'::jsonb, 'test', now()) ON CONFLICT (key) DO UPDATE SET value = settings.value || '{"allow_personal": true}'::jsonb`);
  const u = await makeUser(db, { status: "active", assigned: true });
  userId = u.id;
  api = await loggedIn(app, u);
}, 600_000);   // waiting for the notification-settings lock can outlast the 120 s hook timeout
afterAll(async () => {
  await db.query("DELETE FROM notification_user_prefs WHERE user_id = $1", [userId]);
  await db.end();
  await app.close();
  await releaseNotificationSettingsLock(settingsLock);
});

describe("personal choice for every channel (9651)", () => {
  it("lists all eight channels per type, default on, with the custom columns named", async () => {
    const body = await mine();
    const t = (body.types as Record<string, any>[]).find((x) => x.code === "task_rejected")!;
    expect(t.channels).toEqual({
      in_app: true, email: true, sms: true, whatsapp: true,
      telegram: true, web_push: true, webhook: true, chat: true,
    });
    expect(Array.isArray(body.custom_channels)).toBe(true);
    expect(body.digest_frequency).toBeDefined();
    expect(body.channel_optout).toEqual([]);
  });

  it("saves a choice for every channel and reads it back; a mandatory type is never stored", async () => {
    const all = { in_app: true, email: false, sms: false, whatsapp: false, telegram: false, web_push: false, webhook: false, chat: false, custom_demo: false };
    const r = await put({ task_rejected: all, no_holder: { sms: false, whatsapp: false } });
    expect(r.status).toBe(200);
    const t = (r.body.types as Record<string, any>[]).find((x) => x.code === "task_rejected")!;
    expect(t.channels).toMatchObject(all);
    expect(t).toMatchObject({ in_app: true, email: false });
    const stored = (await db.query("SELECT types FROM notification_user_prefs WHERE user_id = $1", [userId])).rows[0].types;
    expect(stored.task_rejected).toMatchObject(all);
    expect(stored.no_holder).toBeUndefined();
  });

  it("the shared test honours the choice per channel and kind, mandatory always passes", async () => {
    expect(await channelOn(userId, "task_rejected", "whatsapp")).toBe(false);
    expect(await channelOn(userId, "task_rejected", "sms")).toBe(false);
    expect(await channelOn(userId, "task_rejected", "web_push")).toBe(false);
    expect(await channelOn(userId, "task_rejected", "in_app")).toBe(true);
    expect(await channelOn(userId, "no_holder", "whatsapp")).toBe(true);
    const other = await makeUser(db, { status: "active" });
    expect(await channelOn(other.id, "task_rejected", "whatsapp")).toBe(true);
  });

  it("refuses an unknown channel and a non-boolean value", async () => {
    expect((await put({ task_rejected: { pigeon: false } as Record<string, boolean> })).status).toBe(422);
    const v = (await mine()).version;
    const bad = await api.call("put", "/me/notification-prefs", { types: { task_rejected: { sms: "off" } } }, { "If-Match": `"${v}"` });
    expect(bad.status).toBe(422);
  });

  it("turning every channel back on stores nothing for the type", async () => {
    const on = { in_app: true, email: true, sms: true, whatsapp: true, telegram: true, web_push: true, webhook: true, chat: true };
    const r = await put({ task_rejected: on });
    expect(r.status).toBe(200);
    const stored = (await db.query("SELECT types FROM notification_user_prefs WHERE user_id = $1", [userId])).rows[0].types;
    expect(stored.task_rejected).toBeUndefined();
    expect(await channelOn(userId, "task_rejected", "whatsapp")).toBe(true);
  });
});
