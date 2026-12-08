import type { NestExpressApplication } from "@nestjs/platform-express";
import { randomBytes } from "node:crypto";
import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { beginAs, startApp, superDb } from "./helpers";
import type { Actor } from "./wf-helpers";
import { actor, plainAdmin } from "./wf-helpers";

/**
 * ENG-24 (migrations 3030-3035): the unified notifications module. Off by default; a System Admin changes it with a
 * reason, a step-up and If-Match, and the database audits. Every producer writes through notify_emit / notify_one;
 * OFF and ON write exactly the same notification rows, and with the module ON an unknown kind is logged loudly and
 * still delivered (a producer typo never drops a message).
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let user: Actor;
const U = randomBytes(3).toString("hex");

async function modulePut(a: Actor, body: unknown, headers: Record<string, string> = {}) {
  return a.api.call("put", "/settings/notifications-module", body, headers);
}
async function setModule(on: boolean, version: number, reason: string) {
  const r = await modulePut(admin, { enabled: on, reason }, { "If-Match": `"${version}"` });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body as { enabled: boolean; version: number };
}
async function notifRows(uid: string) {
  const r = await db.query(
    `SELECT kind, title, body, link, channel::text AS channel, task_id, region_id, module_key FROM notifications WHERE user_id = $1 ORDER BY id`,
    [uid],
  );
  return r.rows;
}

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  user = await actor(app, db, { level: "entry", grants: [], regions: [1] });
  await db.query(`DELETE FROM notifications WHERE user_id = $1`, [user.user.id]);
}, 120_000);

afterAll(async () => {
  // leave the switch off again, whatever a failure left behind
  await db.query(`UPDATE settings SET value = jsonb_build_object('version', (value ->> 'version')::int + 1, 'enabled', false) WHERE key = 'notifications.module'`);
  await app?.close();
});

describe("the unified notifications module (ENG-24, 3030)", () => {
  it("is off by default, changes with System Admin + reason + step-up + If-Match, and audits", async () => {
    const g0 = await admin.api.call("get", "/settings/notifications-module");
    expect(g0.status).toBe(200);
    expect(g0.body).toMatchObject({ enabled: false, version: 0 });

    expect((await modulePut(admin, { enabled: true, reason: "Unify notifications" })).status).toBe(428); // no If-Match
    expect((await user.api.call("get", "/settings/notifications-module")).status).toBe(403); // read needs admin.settings view
    expect((await modulePut(user, { enabled: true, reason: "Unify notifications" }, { "If-Match": '"0"' })).status).toBe(403); // not a System Admin
    expect((await modulePut(admin, { enabled: true }, { "If-Match": '"0"' })).status).toBe(422); // no reason
    expect((await modulePut(admin, { enabled: "yes", reason: "Bad type" }, { "If-Match": '"0"' })).status).toBe(422); // closed schema

    const on = await setModule(true, 0, "Unify notifications");
    expect(on).toMatchObject({ enabled: true, version: 1 });
    expect((await modulePut(admin, { enabled: false, reason: "Stale" }, { "If-Match": '"0"' })).status).toBe(412); // the version moved

    const audit = await db.query(
      `SELECT action, reason FROM audit_log WHERE entity_type = 'setting' AND entity_id = 'notifications.module' ORDER BY id`,
    );
    expect(audit.rows).toEqual([{ action: "notifications_module_update", reason: "Unify notifications" }]);

    const off = await setModule(false, 1, "Back to the default");
    expect(off).toMatchObject({ enabled: false, version: 2 });
  });

  it("writes exactly the same rows OFF and ON (dedupe modes mirror the producers)", async () => {
    const uid = user.user.id;
    // OFF: plain emit
    await db.query(`SELECT public.notify_emit(ARRAY[$1]::uuid[], 'eng24_probe', 'Probe one', 'body one', '/x')`, [uid]);
    const offRows = await notifRows(uid);
    expect(offRows).toEqual([{ kind: "eng24_probe", title: "Probe one", body: "body one", link: "/x", channel: "in_app", task_id: null, region_id: null, module_key: null }]);

    await setModule(true, 2, "Compare on");
    await db.query(`SELECT public.notify_emit(ARRAY[$1]::uuid[], 'eng24_probe', 'Probe one', 'body one', '/x')`, [uid]);
    const onRows = await notifRows(uid);
    expect(onRows).toEqual([...offRows, ...offRows]); // ON writes the identical row again (dedupe none)

    // title dedupe mirrors the digest producers: a second same kind+title is a no-op, OFF and ON alike
    await db.query(`SELECT public.notify_emit(ARRAY[$1]::uuid[], 'eng24_digest', 'Same title', 'b', '/d', NULL, NULL, NULL, 'title')`, [uid]);
    await db.query(`SELECT public.notify_emit(ARRAY[$1]::uuid[], 'eng24_digest', 'Same title', 'b', '/d', NULL, NULL, NULL, 'title')`, [uid]);
    expect((await notifRows(uid)).filter((r) => r.kind === "eng24_digest")).toHaveLength(1);

    await setModule(false, 3, "Back off");
    await db.query(`SELECT public.notify_emit(ARRAY[$1]::uuid[], 'eng24_digest', 'Same title', 'b', '/d', NULL, NULL, NULL, 'title')`, [uid]);
    expect((await notifRows(uid)).filter((r) => r.kind === "eng24_digest")).toHaveLength(1);

    // notify_one returns the row id; the 1097 notify() writes through the same engine
    const nid = (await db.query(`SELECT public.notify_one($1, 'eng24_one', 'One', NULL, NULL) AS id`, [uid])).rows[0].id;
    expect(nid).toBeTruthy();
    // 3030: notify() now proves its caller in the database, so the legacy call runs as a signed job
    await db.query("BEGIN");
    await beginAs(db, null, { via: "job", jobName: "daily_digest" });
    await db.query(`SELECT public.notify('eng24_legacy', 'task', NULL, ARRAY[$1]::uuid[], 'Legacy title')`, [uid]);
    await db.query("COMMIT");
    expect((await notifRows(uid)).some((r) => r.kind === "eng24_legacy" && r.title === "Legacy title")).toBe(true);
  });

  it("module ON logs an unknown kind loudly and still delivers it; OFF stays silent", async () => {
    const uid = user.user.id;
    const kind = `eng24_unknown_${U}`;
    const logs = () => db.query(`SELECT count(*)::int AS c FROM system_log WHERE source = 'notifications' AND context ->> 'kind' = $1`, [kind]);

    await db.query(`SELECT public.notify_emit(ARRAY[$1]::uuid[], $2, 'Unknown off', NULL, NULL)`, [uid, kind]);
    expect((await logs()).rows[0].c).toBe(0); // OFF: no catalogue check, delivered as before
    expect((await notifRows(uid)).filter((r) => r.kind === kind)).toHaveLength(1);

    await setModule(true, 4, "Kind check on");
    await db.query(`SELECT public.notify_emit(ARRAY[$1]::uuid[], $2, 'Unknown on', NULL, NULL)`, [uid, kind]);
    expect((await logs()).rows[0].c).toBeGreaterThanOrEqual(1); // logged loudly (the fan-out trigger re-emits, so the check may log more than once)
    expect((await notifRows(uid)).filter((r) => r.kind === kind)).toHaveLength(2); // and still delivered

    await setModule(false, 5, "Back off again");
  });
});
