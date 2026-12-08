import type { NestExpressApplication } from "@nestjs/platform-express";
import { randomBytes } from "node:crypto";
import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeUser, startApp, superDb } from "./helpers";
import { Actor, actor, plainAdmin } from "./wf-helpers";

/** Migration 4430 (U-04): one delivery record per notification and channel, written by triggers and the push sender, read only by a System Admin or an admin.settings delegate. */
const U = randomBytes(3).toString("hex");
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let plain: Actor;
let withPush: string;
let sub: string;
let withoutPush: string;

const notify = async (user: string, title: string): Promise<string> =>
  (await db.query(`INSERT INTO notifications (user_id, channel, kind, title, body, link) VALUES ($1, 'in_app', 'task_assigned', $2, 'b', '/x') RETURNING id`, [user, title])).rows[0].id as string;
const rows = async (nid: string): Promise<{ channel: string; status: string; attempts: number; next_attempt_at: string | null; last_error: string | null }[]> =>
  (await db.query(`SELECT channel, status, attempts, next_attempt_at, last_error FROM notification_deliveries WHERE notification_id = $1 ORDER BY channel`, [nid])).rows;
const one = async (nid: string, channel: string) => (await rows(nid)).find((r) => r.channel === channel);

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  plain = await actor(app, db);
  withPush = (await makeUser(db, { status: "active" })).id;
  withoutPush = (await makeUser(db, { status: "active" })).id;
  sub = (await db.query(`INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth) VALUES ($1, $2, 'BPublicKeyForTestingOnly1234567890', 'authsecret12345') RETURNING id`, [withPush, `https://push.example/${U}`])).rows[0].id as string;
});
afterAll(async () => {
  await db?.query(`DELETE FROM push_subscriptions WHERE id = $1`, [sub]);
  await app?.close();
  await db?.end();
});

describe("notification deliveries (4430)", () => {
  it("a stored notification gets an in_app row 'sent'; push is queued only when the person has a browser", async () => {
    const a = await notify(withoutPush, `Deliveries ${U} no browser`);
    expect(await one(a, "in_app")).toMatchObject({ status: "sent", attempts: 0 });
    expect(await one(a, "push")).toBeUndefined();
    const b = await notify(withPush, `Deliveries ${U} browser`);
    expect(await one(b, "in_app")).toMatchObject({ status: "sent" });
    expect(await one(b, "push")).toMatchObject({ status: "queued", last_error: null });
    expect((await one(b, "push"))!.next_attempt_at).not.toBeNull();
  });

  it("the push sender marks the rows: ok is sent, failed counts an attempt, gone with no other browser is skipped", async () => {
    // notification_delivery_push_mark needs the verified 'web_push' job context (Claude-audit gate in 4430); the superuser test session names it with the plain setting (legacy path).
    await db.query(`SELECT set_config('app.job_name', 'web_push', false)`);
    const ok = await notify(withPush, `Deliveries ${U} ok`);
    expect((await db.query(`SELECT notification_delivery_push_mark($1, clock_timestamp() + interval '1 minute', 'ok') AS n`, [sub])).rows[0].n).toBeGreaterThanOrEqual(1);
    expect(await one(ok, "push")).toMatchObject({ status: "sent", last_error: null });
    const failed = await notify(withPush, `Deliveries ${U} failed`);
    await db.query(`SELECT notification_delivery_push_mark($1, clock_timestamp() + interval '1 minute', 'failed')`, [sub]);
    expect(await one(failed, "push")).toMatchObject({ status: "failed", attempts: 1, last_error: "Web Push failed" });
    const gone = await notify(withPush, `Deliveries ${U} gone`);
    await db.query(`SELECT notification_delivery_push_mark($1, clock_timestamp() + interval '1 minute', 'gone')`, [sub]);
    expect(await one(gone, "push")).toMatchObject({ status: "skipped", last_error: "No registered browser left" });
    await expect(db.query(`SELECT notification_delivery_push_mark($1, clock_timestamp(), 'bad')`, [sub])).rejects.toThrow(/bad outcome/);
    await db.query(`SELECT set_config('app.job_name', '', false)`);
  });

  it("the app role cannot call notification_delivery_push_mark without the verified job context (4430 gate)", async () => {
    await db.query('SET ROLE pmis_app');
    try {
      const call = `SELECT notification_delivery_push_mark(gen_random_uuid(), clock_timestamp(), 'ok')`;
      await expect(db.query(call)).rejects.toThrow(/web_push job context/);
      // a plain setting does not stand in for the signed context
      await db.query(`SELECT set_config('app.job_name', 'web_push', false)`);
      await expect(db.query(call)).rejects.toThrow(/web_push job context/);
    } finally {
      await db.query(`SELECT set_config('app.job_name', '', false)`);
      await db.query('RESET ROLE');
    }
  });

  it("a mail row follows the mail_outbox status", async () => {
    const n = await notify(withPush, `Deliveries ${U} mail`);
    const mail = await db.query(`SELECT id, status FROM mail_outbox WHERE dedup_key = $1`, [`notification:${n}`]);
    if (mail.rowCount === 1) {
      expect(await one(n, "mail")).toBeDefined();
      await db.query(`UPDATE mail_outbox SET status = 'sent', attempts = attempts + 1 WHERE id = $1`, [mail.rows[0].id]);
      expect(await one(n, "mail")).toMatchObject({ status: "sent" });
    } else {
      expect(await one(n, "mail")).toBeUndefined();
    }
  });

  it("the admin read gives counts and rows with the channel and status filters, and refuses a bad filter and a person without the right", async () => {
    const all = await admin.api.call("get", "/admin/notification-deliveries?limit=200");
    expect(all.status).toBe(200);
    expect(Array.isArray(all.body.counts)).toBe(true);
    expect((all.body.items as { title: string }[]).some((i) => i.title.includes(`Deliveries ${U}`))).toBe(true);
    const failed = await admin.api.call("get", "/admin/notification-deliveries?channel=push&status=failed&limit=200");
    expect(failed.status).toBe(200);
    const items = failed.body.items as { channel: string; status: string; title: string }[];
    expect(items.every((i) => i.channel === "push" && i.status === "failed")).toBe(true);
    expect(items.some((i) => i.title === `Deliveries ${U} failed`)).toBe(true);
    expect((await admin.api.call("get", "/admin/notification-deliveries?channel=sms")).status).toBe(422);
    expect((await plain.api.call("get", "/admin/notification-deliveries")).status).toBeGreaterThanOrEqual(403);
  });

  it("rows go with their notification, and the application role has no grant on the table", async () => {
    const n = await notify(withoutPush, `Deliveries ${U} delete`);
    expect((await rows(n)).length).toBeGreaterThan(0);
    await db.query(`DELETE FROM notifications WHERE id = $1`, [n]);
    expect(await rows(n)).toEqual([]);
    const role = await db.query(`SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app'`);
    if (role.rowCount === 1) {
      expect((await db.query(`SELECT has_table_privilege('pmis_app', 'notification_deliveries', 'SELECT,INSERT,UPDATE,DELETE') AS p`)).rows[0].p).toBe(false);
    }
  });
});
