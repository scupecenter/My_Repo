import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { Api, delegate, startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';

/**
 * The admin door for the guarded key notify_admins.cooldown_minutes (settings-completeness audit P18, gap #16;
 * migration 9640, contract 0.15.9640): GET / PUT /settings/notify-admins/cooldown. The seed is 60 minutes (0143);
 * me_notify_admins enforces it. The suite puts the setting back to 60 at the end; no other suite reads it.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let noStep: Actor;
let plain: Actor;
let allDelegate: Actor;
let regDelegate: Actor;
const REASON = 'Settings-completeness audit P18, gap 16';

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  noStep = await plainAdmin(app, db, false);
  plain = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
  allDelegate = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
  await delegate(db, allDelegate.user.id, [['settings', 'edit']]);
  regDelegate = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
  await delegate(db, regDelegate.user.id, [['settings', 'edit']], [5]);
  // a previous run may have left another value; the suite starts from the 60-minute seed
  const st = await read(admin);
  if (st.body.cooldown_minutes !== 60) {
    const back = await put(admin, 60, etag(st));
    expect(back.status).toBe(200);
  }
});
afterAll(async () => {
  const st = await read(admin);
  if (st.body.cooldown_minutes !== 60) {
    await put(admin, 60, etag(st));
  }
  await db.end();
  await app.close();
});

const etag = (res: { headers: Record<string, unknown> }): string => String(res.headers.etag);
const read = (who: Actor) => who.api.call('get', '/settings/notify-admins/cooldown');
const put = (who: Actor, cooldown_minutes: unknown, tag?: string, reason: string | undefined = REASON) =>
  who.api.call('put', '/settings/notify-admins/cooldown',
    { cooldown_minutes, ...(reason === undefined ? {} : { reason }) },
    tag === undefined ? {} : { 'If-Match': tag });
const audits = () => q<{ before: any; after: any; reason: string; actor_id: string }>(db,
  `SELECT before, after, reason, actor_id::text AS actor_id FROM audit_log WHERE action = 'notify_admins_cooldown_minutes_update' AND entity_id = 'notify_admins.cooldown_minutes' ORDER BY id`);

describe('GET /settings/notify-admins/cooldown', () => {
  it('every signed-in user reads the 60-minute seed; only a System Admin or an all-regions settings delegate may edit', async () => {
    for (const [who, can] of [[plain, false], [regDelegate, false], [allDelegate, true], [admin, true]] as [Actor, boolean][]) {
      const r = await read(who);
      expect(r.status).toBe(200);
      expect(etag(r)).toMatch(/^"\d{1,10}"$/);
      expect(r.body).toMatchObject({ cooldown_minutes: 60, updated_by: null, can_edit: can });
    }
    expect((await new Api(app).raw('get', '/settings/notify-admins/cooldown')).status).toBe(401);
  });
});

describe('PUT /settings/notify-admins/cooldown', () => {
  it('an admin changes the cooldown; the version changes, the read follows, and one audit row carries before and after', async () => {
    const before = await read(admin);
    const res = await put(admin, 120, etag(before));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ cooldown_minutes: 120, updated_by: { id: admin.user.id } });
    expect(res.body.version).not.toBe(before.body.version);
    expect(etag(res)).toBe(`"${res.body.version}"`);
    expect((await read(plain)).body).toMatchObject({ cooldown_minutes: 120 });
    const logs = await audits();
    expect(logs.at(-1)).toMatchObject({ reason: REASON, actor_id: admin.user.id });
    expect(logs.at(-1)?.before).toMatchObject({ cooldown_minutes: 60 });
    expect(logs.at(-1)?.after).toMatchObject({ cooldown_minutes: 120 });
  });

  it('refuses a non-admin, a region-limited delegate, a missing step-up, bad values, a missing reason, a stale or missing version and a change that changes nothing', async () => {
    const st = await read(admin);
    const tag = etag(st);
    expect((await put(plain, 30, tag)).status).toBe(403);
    expect((await put(regDelegate, 30, tag)).status).toBe(403);
    expect((await put(noStep, 30, tag)).status).toBe(401);
    for (const bad of [0, 1441, 1.5, 'x', null]) expect((await put(admin, bad, tag)).status).toBe(422);
    expect((await put(admin, 30, tag, undefined)).status).toBe(422);
    expect((await put(admin, 30, tag, 'ab')).status).toBe(422);
    expect((await put(admin, 30, tag, 'x'.repeat(1001))).status).toBe(422);
    expect((await admin.api.call('put', '/settings/notify-admins/cooldown', { cooldown_minutes: 30, reason: REASON, extra: 1 }, { 'If-Match': tag })).status).toBe(422);
    expect((await put(admin, 30, '"999999999"')).status).toBe(412);
    expect((await put(admin, 30)).status).toBe(428);
    expect((await put(admin, 120, tag)).status).toBe(409);
    expect((await read(admin)).body).toMatchObject({ cooldown_minutes: 120, version: st.body.version });
  });

  it('an all-regions settings delegate may change it, and the suite leaves the 60-minute seed behind', async () => {
    const st = await read(allDelegate);
    const res = await put(allDelegate, 60, etag(st));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ cooldown_minutes: 60 });
    expect((await read(admin)).body).toMatchObject({ cooldown_minutes: 60 });
    const logs = await audits();
    expect(logs.at(-1)).toMatchObject({ reason: REASON });
    expect(logs.at(-1)?.before).toMatchObject({ cooldown_minutes: 120 });
    expect(logs.at(-1)?.after).toMatchObject({ cooldown_minutes: 60 });
  });
});
