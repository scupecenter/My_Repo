import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { Api, delegate, startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';

/**
 * Admin default of the comfort switches (migration 4173): GET / PUT /settings/comfort-defaults. Everything on by default. Only a System Admin changes it, with a reason,
 * a step-up and If-Match; every change is audited. The suite puts the setting back to all on.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let noStep: Actor;
let plain: Actor;
let delegateAll: Actor;
const REASON = 'Owner request 2026-11-29';
const ALL = { copy_link: true, skip_link: true, peek_keys: true, filter_folders: true, table_options: true, remember_scroll: true };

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
  await db.query(`UPDATE settings SET value = $1::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'ui.comfort_defaults'`, [JSON.stringify(ALL)]);
  await db.end();
  await app.close();
});

const etag = (res: { headers: Record<string, unknown> }): string => String(res.headers.etag);
const read = (who: Actor) => who.api.call('get', '/settings/comfort-defaults');
const put = (who: Actor, body: unknown, tag?: string) => who.api.call('put', '/settings/comfort-defaults', body, tag === undefined ? {} : { 'If-Match': tag });
const audits = () => q<{ before: any; after: any; reason: string }>(db, `SELECT before, after, reason FROM audit_log WHERE action = 'comfort_defaults_update' AND entity_id = 'ui.comfort_defaults' ORDER BY id`);

describe('comfort defaults (4173)', () => {
  it('is all on by default; every signed-in user reads it, only a System Admin can edit, and a signed-out caller gets 401', async () => {
    await db.query(`UPDATE settings SET value = $1::jsonb, updated_at = now() WHERE key = 'ui.comfort_defaults'`, [JSON.stringify(ALL)]);
    for (const [who, can] of [[plain, false], [delegateAll, false], [admin, true]] as [Actor, boolean][]) {
      const r = await read(who);
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({ values: ALL, can_edit: can });
      expect(etag(r)).toMatch(/^"\d{1,10}"$/);
    }
    expect((await new Api(app).raw('get', '/settings/comfort-defaults')).status).toBe(401);
    const tag = etag(await read(admin));
    for (const who of [plain, delegateAll]) expect((await put(who, { values: { skip_link: false }, reason: REASON }, tag)).status).toBe(403);
  });

  it('checks the body, If-Match and the step-up', async () => {
    const tag = etag(await read(admin));
    const v = { skip_link: false };
    expect((await put(admin, { values: v, reason: REASON })).status).toBe(428);
    expect((await put(admin, { values: v, reason: 'x' }, tag)).status).toBe(422);
    expect((await put(admin, { reason: REASON }, tag)).status).toBe(422);
    expect((await put(admin, { values: { skip_link: 'no' }, reason: REASON }, tag)).status).toBe(422);
    expect((await put(admin, { values: { other: false }, reason: REASON }, tag)).status).toBe(422);
    expect((await put(admin, { values: v, reason: REASON }, '"999999"')).status).toBe(412);
    expect((await put(noStep, { values: v, reason: REASON }, tag)).status).toBe(401);
  });

  it('saves only the switches sent (audited with before and after), refuses the same values again (409), and a stale tag (412)', async () => {
    const before = await audits();
    const cur = await read(admin);
    const ok = await put(admin, { values: { skip_link: false, peek_keys: false }, reason: REASON }, etag(cur));
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ values: { ...ALL, skip_link: false, peek_keys: false }, can_edit: true });
    expect((await read(plain)).body).toMatchObject({ values: { skip_link: false, copy_link: true } });
    expect((await put(admin, { values: { skip_link: false }, reason: REASON }, etag(ok))).status).toBe(409);
    expect((await put(admin, { values: { skip_link: true }, reason: REASON }, etag(cur))).status).toBe(412);
    const rows = await audits();
    expect(rows.length).toBe(before.length + 1);
    expect(rows[rows.length - 1]).toMatchObject({ before: ALL, after: { ...ALL, skip_link: false, peek_keys: false }, reason: REASON });
    const back = await put(admin, { values: ALL, reason: REASON }, etag(ok));
    expect(back.status).toBe(200);
    expect(back.body).toMatchObject({ values: ALL });
  });

  it('the comfort_defaults_value door refuses a session with no signed-in actor', async () => {
    const bare = await superDb();
    try {
      for (const call of ['comfort_defaults_value()']) {
        await expect(bare.query(`SELECT ${call}`), call).rejects.toThrow(/no signed-in actor/);
      }
    } finally {
      await bare.end();
    }
  });
});
