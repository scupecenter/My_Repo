import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { Api, delegate, startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';

/**
 * Favourite UI profile (migration 0881): the caller's own profiles (/ui-profiles) and the admin default (/settings/ui-profile-default). Only a System Admin changes it, with a reason,
 * a step-up and If-Match; every change is audited. The suite puts the default back to empty.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let noStep: Actor;
let plain: Actor;
let delegateAll: Actor;
const REASON = 'Owner request 2026-11-29';
const EMPTY = {};

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  noStep = await plainAdmin(app, db, false);
  plain = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
  delegateAll = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
  await delegate(db, delegateAll.user.id, [['settings', 'edit']]);
});
afterAll(async () => {
  await db.query(`UPDATE settings SET value = $1::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'ui.profile_default'`, [JSON.stringify(EMPTY)]);
  await db.end();
  await app.close();
});

const etag = (res: { headers: Record<string, unknown> }): string => String(res.headers.etag);
const read = (who: Actor) => who.api.call('get', '/settings/ui-profile-default');
const put = (who: Actor, body: unknown, tag?: string) => who.api.call('put', '/settings/ui-profile-default', body, tag === undefined ? {} : { 'If-Match': tag });
const audits = () => q<{ before: any; after: any; reason: string }>(db, `SELECT before, after, reason FROM audit_log WHERE action = 'ui_profile_default_update' AND entity_id = 'ui.profile_default' ORDER BY id`);

const list = (who: Actor) => who.api.call('get', '/ui-profiles');
const save = (who: Actor, body: unknown) => who.api.call('post', '/ui-profiles', body);

describe('personal UI profiles (0881)', () => {
  it('saves, lists only the caller\'s own, keeps one favourite, renames, refuses a duplicate name and hides on delete', async () => {
    const a = await save(plain, { name: 'Field', values: { skip_link: false, motion: 'reduced' }, favourite: true });
    expect(a.status).toBe(201);
    expect(a.body).toMatchObject({ name: 'Field', favourite: true, values: { skip_link: false, motion: 'reduced' } });
    expect((await save(plain, { name: 'field', values: {} })).status).toBe(409);
    const b = await save(plain, { name: 'Office', values: { swipe: false, site_layout: 'timeline' }, favourite: true });
    expect(b.status).toBe(201);
    const mine = (await list(plain)).body as { items: { name: string; favourite: boolean }[] };
    expect(mine.items.map((x) => [x.name, x.favourite])).toEqual([['Office', true], ['Field', false]]);
    expect(((await list(admin)).body as { items: unknown[] }).items.filter((x: any) => ['Field', 'Office'].includes(x.name))).toHaveLength(0);
    const ren = await plain.api.call('patch', `/ui-profiles/${(a.body as { id: string }).id}`, { name: 'Laptop', favourite: true });
    expect(ren.status).toBe(200);
    expect(ren.body).toMatchObject({ name: 'Laptop', favourite: true });
    expect((await plain.api.call('patch', `/ui-profiles/${(b.body as { id: string }).id}`, { name: 'laptop' })).status).toBe(409);
    expect((await plain.api.call('patch', `/ui-profiles/${(a.body as { id: string }).id}`, { values: { unknown_key: true } })).status).toBe(422);
    expect((await admin.api.call('patch', `/ui-profiles/${(a.body as { id: string }).id}`, { name: 'Steal' })).status).toBe(404);
    expect((await plain.api.call('post', `/ui-profiles/${(a.body as { id: string }).id}/archive`)).status).toBe(200);
    expect((await plain.api.call('post', `/ui-profiles/${(a.body as { id: string }).id}/archive`)).status).toBe(404);
    const rows = await q<{ is_active: boolean }>(db, `SELECT is_active FROM user_ui_profiles WHERE id = $1`, [(a.body as { id: string }).id]);
    expect(rows).toEqual([{ is_active: false }]);
    expect((await new Api(app).raw('get', '/ui-profiles')).status).toBe(401);
  });

  it('checks the body', async () => {
    expect((await save(plain, { name: '', values: {} })).status).toBe(422);
    expect((await save(plain, { name: 'x'.repeat(61), values: {} })).status).toBe(422);
    expect((await save(plain, { name: 'Bad', values: { motion: 'fast' } })).status).toBe(422);
    expect((await save(plain, { name: 'Bad', values: { swipe: 'yes' } })).status).toBe(422);
    expect((await save(plain, { name: 'Bad', values: {}, other: 1 })).status).toBe(422);
  });
});

describe('default profile (0881)', () => {
  it('is empty by default; everyone reads it, only a System Admin edits, and a signed-out caller gets 401', async () => {
    await db.query(`UPDATE settings SET value = $1::jsonb, updated_at = now() WHERE key = 'ui.profile_default'`, [JSON.stringify(EMPTY)]);
    for (const [who, can] of [[plain, false], [delegateAll, false], [admin, true]] as [Actor, boolean][]) {
      const r = await read(who);
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({ values: EMPTY, can_edit: can });
      expect(etag(r)).toMatch(/^"\d{1,10}"$/);
    }
    expect((await new Api(app).raw('get', '/settings/ui-profile-default')).status).toBe(401);
    const tag = etag(await read(admin));
    for (const who of [plain, delegateAll]) expect((await put(who, { values: { swipe: false }, reason: REASON }, tag)).status).toBe(403);
  });

  it('checks the body, If-Match and the step-up', async () => {
    const tag = etag(await read(admin));
    const v = { swipe: false };
    expect((await put(admin, { values: v, reason: REASON })).status).toBe(428);
    expect((await put(admin, { values: v, reason: 'x' }, tag)).status).toBe(422);
    expect((await put(admin, { reason: REASON }, tag)).status).toBe(422);
    expect((await put(admin, { values: { skip_link: false }, reason: REASON }, tag)).status).toBe(422);
    expect((await put(admin, { values: { motion: 'fast' }, reason: REASON }, tag)).status).toBe(422);
    expect((await put(admin, { values: v, reason: REASON }, '"999999"')).status).toBe(412);
    expect((await put(noStep, { values: v, reason: REASON }, tag)).status).toBe(401);
  });

  it('saves (audited with before and after), refuses the same values again (409), and a stale tag (412)', async () => {
    const before = await audits();
    const cur = await read(admin);
    const ok = await put(admin, { values: { swipe: false, motion: 'reduced' }, reason: REASON }, etag(cur));
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ values: { swipe: false, motion: 'reduced' }, can_edit: true });
    expect((await read(plain)).body).toMatchObject({ values: { swipe: false, motion: 'reduced' } });
    expect((await put(admin, { values: { swipe: false, motion: 'reduced' }, reason: REASON }, etag(ok))).status).toBe(409);
    expect((await put(admin, { values: { swipe: true }, reason: REASON }, etag(cur))).status).toBe(412);
    const rows = await audits();
    expect(rows.length).toBe(before.length + 1);
    expect(rows[rows.length - 1]).toMatchObject({ before: EMPTY, after: { swipe: false, motion: 'reduced' }, reason: REASON });
    const back = await put(admin, { values: {}, reason: REASON }, etag(ok));
    expect(back.status).toBe(200);
    expect(back.body).toMatchObject({ values: EMPTY });
  });

  it('the ui_profile_default_value door refuses a session with no signed-in actor', async () => {
    await expect(db.query('SELECT ui_profile_default_value()')).rejects.toThrow(/no signed-in actor/);
  });
});
