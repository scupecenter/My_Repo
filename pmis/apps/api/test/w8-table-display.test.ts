import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { delegate, startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';

/**
 * W8 item 4 (migration 0148, contract 0.15.68): the defaults of the Display menu are a general setting (Administration > Settings > Display), read by
 * every signed-in user, written by a System Admin or an all-regions delegate of admin.settings with a reason and If-Match, audited; saved views keep the
 * Display options of a view and the middle density.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let plain: Actor;
let delegateAll: Actor;
let delegateReg: Actor;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  plain = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [4], modules: null });
  delegateAll = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [4], modules: null });
  await delegate(db, delegateAll.user.id, [['admin.settings', 'edit']]);
  delegateReg = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [4], modules: null });
  await delegate(db, delegateReg.user.id, [['admin.settings', 'edit']], [4]);
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const etag = (res: { headers: Record<string, unknown> }): string => String(res.headers.etag);
const codes = (res: { body: any }): string[] => (res.body.errors ?? []).map((e: { path: string; code: string }) => `${e.path}:${e.code}`).sort();
const put = (who: Actor, body: unknown, tag?: string) => who.api.call('put', '/settings/table-display', body, tag === undefined ? {} : { 'If-Match': tag });
const GOOD = { size: 'lg', align: 'center', density: 'normal', wrap: true, zebra: false, groupbar: false, rangeedit: false, select_all_max: 2000 };

describe('W8: Settings > Display (table display defaults)', () => {
  it('every signed-in user reads the defaults (the seed before any save) with an ETag', async () => {
    const res = await plain.api.call('get', '/settings/table-display');
    expect(res.status).toBe(200);
    expect(Object.keys(res.body.defaults).sort()).toEqual(['align', 'density', 'groupbar', 'paste_create', 'paste_create_max_rows', 'rangeedit', 'select_all_max', 'size', 'wrap', 'zebra']);
    expect(etag(res)).toBe(`"${res.body.version}"`);
  });

  it('refuses a plain user and a one-region delegate; needs a reason; closed body with field errors; If-Match', async () => {
    const cur = await admin.api.call('get', '/settings/table-display');
    expect((await put(plain, { defaults: GOOD, reason: 'Try it' }, etag(cur))).status).toBe(403);
    expect((await put(delegateReg, { defaults: GOOD, reason: 'Try it' }, etag(cur))).status).toBe(403);
    expect((await put(admin, { defaults: GOOD }, etag(cur))).status).toBe(422);
    const bad = await put(admin, { defaults: { size: 'xl', align: 'left', density: 'tight', wrap: 'yes', zebra: true, font: 1 }, extra: 1, reason: 'Bad values' }, etag(cur));
    expect(bad.status).toBe(422);
    expect(codes(bad)).toEqual(['/defaults/align:invalid', '/defaults/density:invalid', '/defaults/font:unknown_key', '/defaults/size:invalid', '/defaults/wrap:invalid', '/extra:unknown_key']);
  });

  it('an all-regions delegate saves, the version moves, a stale ETag is refused, and the change is audited with before and after', async () => {
    const cur = await admin.api.call('get', '/settings/table-display');
    const res = await put(delegateAll, { defaults: GOOD, reason: 'Larger text for the field teams' }, etag(cur));
    expect(res.status).toBe(200);
    expect(res.body.defaults).toEqual(GOOD);
    expect(res.body.updated_by).toMatchObject({ id: delegateAll.user.id });
    expect(etag(res)).not.toBe(etag(cur));
    expect((await put(admin, { defaults: GOOD, reason: 'Stale' }, etag(cur))).status).toBe(412);
    const rows = await db.query("SELECT entity_id, before, after, reason FROM audit_log WHERE action = 'table_display_update' ORDER BY id DESC LIMIT 1");
    expect(rows.rows[0]).toMatchObject({ entity_id: 'table.display', reason: 'Larger text for the field teams', after: GOOD });
    expect(rows.rows[0].before).toEqual(cur.body.defaults);
    expect((await plain.api.call('get', '/settings/table-display')).body.defaults).toEqual(GOOD);
    // back to the seed so other suites see the default look
    const back = await put(admin, { defaults: { size: 'md', align: 'start', density: 'comfortable', wrap: false, zebra: true }, reason: 'Back to the default' }, etag(res));
    expect(back.status).toBe(200);
  });

  it('N-054: rangeedit is optional in a PUT (an older client), reads as on when missing, and must be true or false', async () => {
    const cur = await admin.api.call('get', '/settings/table-display');
    expect(cur.body.defaults.rangeedit).toBe(true);
    const base = { size: 'md', align: 'start', density: 'comfortable', wrap: false, zebra: true, groupbar: true };
    const bad = await put(admin, { defaults: { ...base, rangeedit: 'yes' }, reason: 'Bad value' }, etag(cur));
    expect(bad.status).toBe(422);
    expect(codes(bad)).toEqual(['/defaults/rangeedit:invalid']);
    const old = await put(admin, { defaults: base, reason: 'Older client without rangeedit' }, etag(cur));
    expect(old.status).toBe(200);
    expect(old.body.defaults.rangeedit).toBe(true);
    const off = await put(admin, { defaults: { ...base, rangeedit: false }, reason: 'Range editing off' }, etag(old));
    expect(off.status).toBe(200);
    expect(off.body.defaults.rangeedit).toBe(false);
    const back = await put(admin, { defaults: { ...base, rangeedit: true }, reason: 'Back to the default' }, etag(off));
    expect(back.status).toBe(200);
  });

  it('C3-5 (10420): paste_create is optional in a PUT, reads as off when missing, and paste_create_max_rows must be 1..500', async () => {
    const cur = await admin.api.call('get', '/settings/table-display');
    expect(cur.body.defaults.paste_create).toBe(false);
    expect(cur.body.defaults.paste_create_max_rows).toBe(500);
    const base = { size: 'md', align: 'start', density: 'comfortable', wrap: false, zebra: true, groupbar: true };
    const bad = await put(admin, { defaults: { ...base, paste_create: 'yes', paste_create_max_rows: 0 }, reason: 'Bad values' }, etag(cur));
    expect(bad.status).toBe(422);
    expect(codes(bad)).toEqual(['/defaults/paste_create:invalid', '/defaults/paste_create_max_rows:invalid']);
    const old = await put(admin, { defaults: base, reason: 'Older client without paste_create' }, etag(cur));
    expect(old.status).toBe(200);
    expect(old.body.defaults.paste_create).toBe(false);
    expect(old.body.defaults.paste_create_max_rows).toBe(500);
    const on = await put(admin, { defaults: { ...base, paste_create: true, paste_create_max_rows: 100 }, reason: 'Paste-create on' }, etag(old));
    expect(on.status).toBe(200);
    expect(on.body.defaults.paste_create).toBe(true);
    expect(on.body.defaults.paste_create_max_rows).toBe(100);
    const back = await put(admin, { defaults: { ...base, paste_create: false, paste_create_max_rows: 500 }, reason: 'Back to the default' }, etag(on));
    expect(back.status).toBe(200);
  });

  it('Item 9: groupbar is optional in a PUT (an older client), reads as on when missing, and must be true or false', async () => {
    const cur = await admin.api.call('get', '/settings/table-display');
    expect(cur.body.defaults.groupbar).toBe(true);
    const bad = await put(admin, { defaults: { size: 'md', align: 'start', density: 'comfortable', wrap: false, zebra: true, groupbar: 'yes' }, reason: 'Bad value' }, etag(cur));
    expect(bad.status).toBe(422);
    expect(codes(bad)).toEqual(['/defaults/groupbar:invalid']);
    const old = await put(admin, { defaults: { size: 'md', align: 'start', density: 'comfortable', wrap: false, zebra: true }, reason: 'Older client without groupbar' }, etag(cur));
    expect(old.status).toBe(200);
    expect(old.body.defaults.groupbar).toBe(true);
    const off = await put(admin, { defaults: { size: 'md', align: 'start', density: 'comfortable', wrap: false, zebra: true, groupbar: false }, reason: 'Group summary off' }, etag(old));
    expect(off.status).toBe(200);
    expect(off.body.defaults.groupbar).toBe(false);
    const back = await put(admin, { defaults: { size: 'md', align: 'start', density: 'comfortable', wrap: false, zebra: true, groupbar: true }, reason: 'Back to the default' }, etag(off));
    expect(back.status).toBe(200);
  });

  it('align takes start, center and end (contract 0.15.4990) and refuses anything else', async () => {
    const cur = await admin.api.call('get', '/settings/table-display');
    const base = { size: 'md', density: 'comfortable', wrap: false, zebra: true, groupbar: true };
    const bad = await put(admin, { defaults: { ...base, align: 'right' }, reason: 'Bad value' }, etag(cur));
    expect(bad.status).toBe(422);
    expect(codes(bad)).toEqual(['/defaults/align:invalid']);
    const end = await put(admin, { defaults: { ...base, align: 'end' }, reason: 'Align text to the end' }, etag(cur));
    expect(end.status).toBe(200);
    expect(end.body.defaults.align).toBe('end');
    const back = await put(admin, { defaults: { ...base, align: 'start' }, reason: 'Back to the default' }, etag(end));
    expect(back.status).toBe(200);
    expect(back.body.defaults.align).toBe('start');
  });

  it('N-059: select_all_max is optional in a PUT, reads 2000 by default, and must be a whole number from 100 to 5000', async () => {
    const cur = await admin.api.call('get', '/settings/table-display');
    expect(cur.body.defaults.select_all_max).toBe(2000);
    const base = { size: 'md', align: 'start', density: 'comfortable', wrap: false, zebra: true, groupbar: true };
    const bad = await put(admin, { defaults: { ...base, select_all_max: 50 }, reason: 'Too small' }, etag(cur));
    expect(bad.status).toBe(422);
    expect(codes(bad)).toEqual(['/defaults/select_all_max:invalid']);
    const ok = await put(admin, { defaults: { ...base, select_all_max: 3000 }, reason: 'Allow more rows' }, etag(cur));
    expect(ok.status).toBe(200);
    expect(ok.body.defaults.select_all_max).toBe(3000);
    const back = await put(admin, { defaults: { ...base, select_all_max: 2000 }, reason: 'Back to the default' }, etag(ok));
    expect(back.status).toBe(200);
  });

  it('the setting cannot be written around its door (the app role changes nothing; the guard trigger refuses)', async () => {
    const before = (await db.query("SELECT value FROM settings WHERE key = 'table.display'")).rows[0]?.value;
    try { await db.query("SET ROLE sham_app; UPDATE settings SET value = '{}' WHERE key = 'table.display'"); } catch { /* refused */ }
    await db.query('RESET ROLE');
    expect((await db.query("SELECT value FROM settings WHERE key = 'table.display'")).rows[0]?.value).toEqual(before);
    // nor can it be deleted
    try { await db.query("SET ROLE sham_app; DELETE FROM settings WHERE key = 'table.display'"); } catch { /* refused */ }
    await db.query('RESET ROLE');
    expect((await db.query("SELECT count(*)::int AS n FROM settings WHERE key = 'table.display'")).rows[0].n).toBe(before === undefined ? 0 : 1);
  });

  it('a saved view keeps the Display options and the middle density; unknown Display keys are refused', async () => {
    const ok = await plain.api.call('post', '/saved-views', { screen_key: 'sites', name: 'W8 display', filters: {}, columns: { density: 'normal', display: { size: 'sm', align: 'center', wrap: true, zebra: false, groupbar: false } } });
    expect(ok.status).toBe(201);
    const got = await plain.api.call('get', `/saved-views/${ok.body.id}`);
    expect(got.body.columns).toMatchObject({ density: 'normal', display: { size: 'sm', align: 'center', wrap: true, zebra: false, groupbar: false } });
    const bad = await plain.api.call('post', '/saved-views', { screen_key: 'sites', name: 'W8 bad', columns: { display: { font: 'x' } } });
    expect(bad.status).toBe(422);
  });
});
