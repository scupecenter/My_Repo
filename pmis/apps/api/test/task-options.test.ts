import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, makeSite, makeTask, plainAdmin } from './wf-helpers';

/**
 * Task options (migration 5157): AUD-WF-03 (the default start of D6 is the TE MOS date) and AUD-WF-07 (the author edits a comment for N minutes). Both off by default,
 * changed only by a System Admin with a reason and If-Match. The suite puts the setting back to its default.
 */
const REGION = 7;
const OFF = { d6_start_from_te_mos: false, comment_edit_minutes: 0 };
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let a: Actor;
let b: Actor;
let task: string;

const setOpts = (v: unknown) => db.query(`UPDATE settings SET value = $1::jsonb, updated_at = now() WHERE key = 'workflow.task_options'`, [JSON.stringify(v)]);
const etag = (res: { headers: Record<string, unknown> }): string => String(res.headers.etag);
const post = (who: Actor, t: string, body: unknown) => who.api.call('post', `/tasks/${t}/comments`, body);
const edit = (who: Actor, id: string, body: unknown) => who.api.call('patch', `/comments/${id}`, body);
const defaultStart = async (t: string): Promise<string> => (await q<{ d: string }>(db, `SELECT wf_default_start($1::uuid)::text AS d`, [t]))[0]!.d;
const today = async (): Promise<string> => (await q<{ d: string }>(db, `SELECT cal_today()::text AS d`))[0]!.d;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  a = await actor(app, db, { level: 'entry', grants: G('sites', 'view', 'edit'), regions: [REGION], modules: null });
  b = await actor(app, db, { level: 'entry', grants: G('sites', 'view', 'edit'), regions: [REGION], modules: null });
  task = await makeTask(db, await makeSite(db, REGION), 'A1', 'open');
});
afterAll(async () => {
  await setOpts(OFF);
  await db.end();
  await app.close();
});

describe('task options (5157)', () => {
  it('the setting: everyone reads it, only a System Admin saves it (reason, If-Match, audit); both start off', async () => {
    await setOpts(OFF);
    const cur = await a.api.call('get', '/settings/task-options');
    expect(cur.status).toBe(200);
    expect(cur.body).toMatchObject({ ...OFF, can_edit: false });
    const put = (who: Actor, body: unknown, tag?: string) => who.api.call('put', '/settings/task-options', body, tag === undefined ? {} : { 'If-Match': tag });
    const on = { d6_start_from_te_mos: true, comment_edit_minutes: 15, reason: 'Story rules WF-03 and WF-07' };
    expect((await put(a, on, etag(cur))).status).toBe(403);
    const tag = etag(await admin.api.call('get', '/settings/task-options'));
    expect((await put(admin, on)).status).toBe(428);
    expect((await put(admin, { ...on, reason: 'x' }, tag)).status).toBe(422);
    expect((await put(admin, { ...on, comment_edit_minutes: 2000 }, tag)).status).toBe(422);
    const saved = await put(admin, on, tag);
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ d6_start_from_te_mos: true, comment_edit_minutes: 15 });
    expect((await put(admin, { ...on, reason: 'Same again please' }, etag(saved))).status).toBe(409);
    const rows = await q<{ after: unknown }>(db, `SELECT after FROM audit_log WHERE action = 'task_options_update' AND entity_id = 'workflow.task_options' ORDER BY id DESC LIMIT 1`);
    expect(rows[0]?.after).toMatchObject({ d6_start_from_te_mos: true, comment_edit_minutes: 15 });
  });

  it('WF-03: D6 starts from the TE MOS date only when the option is on, D5 has an actual date that is not in the future, and the task is D6', async () => {
    const site = await makeSite(db, REGION);
    const d6 = await makeTask(db, site, 'D6', 'open');
    const d5 = await makeTask(db, site, 'D5', 'approved', { actualDate: '2026-01-10' });
    const t = await today();
    await setOpts(OFF);
    expect(await defaultStart(d6)).toBe(t); // off: today
    await setOpts({ d6_start_from_te_mos: true, comment_edit_minutes: 0 });
    expect(await defaultStart(d6)).toBe('2026-01-10');
    expect(await defaultStart(d5)).toBe(t); // another task: today
    await db.query(`UPDATE task_instances SET actual_date = NULL WHERE id = $1`, [d5]);
    expect(await defaultStart(d6)).toBe(t); // D5 has no date: today
    await db.query(`UPDATE task_instances SET actual_date = (cal_today() + 5) WHERE id = $1`, [d5]);
    expect(await defaultStart(d6)).toBe(t); // a future TE MOS date is never used
    await setOpts(OFF);
  });

  it('wf_start reads the helper: the patched definition carries it and no longer carries the plain default', async () => {
    const r = await q<{ def: string }>(db, `SELECT pg_get_functiondef('public.wf_start(uuid, integer, date)'::regprocedure) AS def`);
    expect(r[0]!.def).toContain('coalesce(p_start, public.wf_default_start(p_task))');
    expect(r[0]!.def).not.toContain('coalesce(p_start, public.cal_today())');
  });

  it('WF-07: editing is refused while off; on, only the author edits, inside the window, and the audit keeps both texts', async () => {
    await setOpts(OFF);
    const c = (await post(a, task, { body: 'first wording' })).body;
    expect((await edit(a, c.id, { body: 'second wording' })).status).toBe(422); // off
    await setOpts({ d6_start_from_te_mos: false, comment_edit_minutes: 15 });
    expect((await edit(b, c.id, { body: 'not mine' })).status).toBe(403);
    expect((await edit(a, c.id, { body: '   ' })).status).toBe(422);
    const ok = await edit(a, c.id, { body: 'second wording' });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ id: c.id, body: 'second wording' });
    expect(ok.body.edited_at).not.toBeNull();
    const list = (await b.api.call('get', `/tasks/${task}/comments`)).body.items;
    expect(list.find((x: { id: string }) => x.id === c.id)).toMatchObject({ body: 'second wording' });
    const audit = await q<{ before: { body: string }; after: { body: string } }>(db, `SELECT before, after FROM audit_log WHERE action = 'comment_edit' AND entity_id = $1`, [c.id]);
    expect(audit[0]).toMatchObject({ before: { body: 'first wording' }, after: { body: 'second wording' } });
    // after the window
    await db.query(`UPDATE comments SET created_at = now() - interval '16 minutes' WHERE id = $1`, [c.id]);
    expect((await edit(a, c.id, { body: 'too late' })).status).toBe(422);
    // a comment is never deleted, and a stranger cannot edit what they cannot read
    const stranger = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [REGION + 1 > 7 ? 6 : REGION + 1], modules: null });
    expect((await edit(stranger, c.id, { body: 'hello' })).status).toBe(404);
    expect((await db.query(`SELECT count(*)::int AS n FROM comments WHERE id = $1`, [c.id])).rows[0].n).toBe(1);
    await setOpts(OFF);
  });
});
