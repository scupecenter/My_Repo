import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { startApp, superDb } from './helpers';
import { G, Team, approveFlex, post, recPath, regCell } from './reg-helpers';
import { Actor, actor, makeSite } from './wf-helpers';

/**
 * DAY1-4 (behaviour): GET /sites/{id}/pending-changes. The open Change Control drafts of one site, one per field: `entry`, `in_review` and `in_approval`
 * count, a decided record does not; a second draft of the same field_item does not double-count; a returned draft carries the L2 note; a caller of
 * another region gets 404 and a caller without the Change Control view gets 403. Region 4 (no other suite sets Change Control cells there); the suites
 * that touch the register share the advisory lock 770101.
 */
let app: NestExpressApplication;
let db: PgClient;
const R = 4;
let lead: Actor;      // L1 of Change Control in the region, sees the site
let l2: Actor;        // L2 of Change Control
let viewer: Actor;    // sites and Change Control view in the region
let outside: Actor;   // the same rights, another region
let noCc: Actor;      // sites view only: no Change Control

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  lead = await actor(app, db, { level: 'entry', grants: [...G('sites', 'view'), ...G('change_control', 'view', 'create', 'edit')], regions: [R], modules: null });
  l2 = await actor(app, db, { level: 'approve', grants: [...G('sites', 'view'), ...G('change_control', 'view', 'approve')], regions: [R], modules: null });
  viewer = await actor(app, db, { grants: [...G('sites', 'view'), ...G('change_control', 'view')], regions: [R], modules: null });
  outside = await actor(app, db, { grants: [...G('sites', 'view'), ...G('change_control', 'view')], regions: [5], modules: null });
  noCc = await actor(app, db, { grants: G('sites', 'view'), regions: [R], modules: null });
});
beforeEach(async () => {
  await db.query('SELECT pg_advisory_lock(770101)');
  await regCell(db, 'change_control', R, 'entry', { user: [lead.user.id] });
  await regCell(db, 'change_control', R, 'approve', { user: [l2.user.id] });
});
afterEach(async () => { await db.query('SELECT pg_advisory_unlock(770101)'); });
afterAll(async () => {
  await db.end();
  await app.close();
});

const pending = (id: string) => `/sites/${id}/pending-changes`;
let n = 0;
/** A hand-made Change Control draft of one field of the site (the same shape a proposal writes). */
const mk = async (siteId: string, field: string, old: unknown, val: unknown) => {
  const r = await lead.api.call('post', recPath('change_control'), {
    site_id: siteId,
    data: { change_id: `PC-${++n}`, change_type: 'Data Correction', change_scope: 'Field', reason: 'x', field_item: field, old_value: old, new_value: val },
  });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body as { id: string; version: number };
};
const names = async (id: string) => (await q<{ name: string; name_ar: string | null }>(db, 'SELECT name, name_ar FROM sites WHERE id = $1', [id]))[0]!;

describe('GET /sites/:id/pending-changes (DAY1-4)', () => {
  it('counts the open drafts once per field, carries the return note, and refuses the wrong region and the missing register view', async () => {
    const site = await makeSite(db, R, { prefix: 'PC' });
    const t: Team = { entry: lead, review: lead, approve: l2, site, region: R, key: 'change_control' };

    // two drafts of the Arabic name: one item, not two
    await mk(site.id, 'site.name_ar', '(none)', `اسم ${n}`);
    await mk(site.id, 'site.name_ar', '(none)', `اسم آخر ${n}`);
    // the English name in review, then decided (approved): first it counts, then it is gone
    const nm = await names(site.id);
    const rec = await mk(site.id, 'site.name', nm.name, `Corrected ${n}`);
    const sub = await post(t.entry.api, 'change_control', rec.id, 'submit', rec.version);
    expect(sub.status).toBe(200);
    expect(sub.body.state).toBe('in_approval');

    let res = await viewer.api.call('get', pending(site.id));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.count).toBe(2);
    expect(res.body.items).toHaveLength(2);
    expect(res.body.items.map((i: { field_item: string }) => i.field_item).sort()).toEqual(['site.name', 'site.name_ar']);
    const inRev = res.body.items.find((i: { field_item: string }) => i.field_item === 'site.name')!;
    expect(inRev).toMatchObject({ record_id: rec.id, state: 'in_approval', old_value: nm.name, returned: false, return_note: null });

    // the name is approved (decided: no longer counts); coordinates approved straight after, never counted
    await t.approve.api.stepUp(t.approve.user.password);
    const doneRes = await post(t.approve.api, 'change_control', rec.id, 'approve', sub.body.version);
    expect(doneRes.status, JSON.stringify(doneRes.body)).toBe(200);
    const done = doneRes.body;
    expect(done.state).toBe('approved');
    const co = await mk(site.id, 'site.coordinates', '(none)', '32.90, 13.18');
    expect((await approveFlex(t, co.id, co.version)).state).toBe('approved');

    // a new name draft goes back to approval (counts), then L2 returns it with a note (counts, with the note)
    const cur = (await names(site.id)).name;
    const back = await mk(site.id, 'site.name', cur, `Final ${n}`);
    const flow = await post(t.entry.api, 'change_control', back.id, 'submit', back.version);
    expect(flow.body.state).toBe('in_approval');
    const ret = await post(t.approve.api, 'change_control', back.id, 'reject', flow.body.version, { note: 'Fix the spelling' });
    expect(ret.status, JSON.stringify(ret.body)).toBe(200);
    res = await viewer.api.call('get', pending(site.id));
    expect(res.body.count).toBe(2);
    expect(res.body.items.find((i: { field_item: string }) => i.field_item === 'site.name'))
      .toMatchObject({ record_id: back.id, state: 'entry', returned: true, return_note: 'Fix the spelling' });

    // a caller of another region does not see the site; a caller without the Change Control view is refused
    expect((await outside.api.call('get', pending(site.id))).status).toBe(404);
    const denied = await noCc.api.call('get', pending(site.id));
    expect(denied.status).toBe(403);
    expect(denied.body.code).toBe('module_forbidden');
  });
});
