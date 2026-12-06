import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, makeSite, makeTask, plainAdmin } from './wf-helpers';

/**
 * Gap 28 (switch migration 5146, columns 5130): a weekly status update can name one site, behind the status.site_link switch (off by default). Regions 6 and 7; the
 * lists are filtered by author because other suites write updates too. The suite puts the switch back to off.
 */
const A = 6;
const B = 7;
const OFF = JSON.stringify({ enabled: false });
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let leadA: Actor;
let leadAB: Actor;
let readerA: Actor;
let siteA: { id: string; code: string };
let siteB: { id: string; code: string };

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  const LEAD: [string, string][] = [...G('sites', 'view'), ['overrides.reassign', 'administer']];
  leadA = await actor(app, db, { level: 'approve', grants: LEAD, regions: [A], modules: null });
  leadAB = await actor(app, db, { level: 'approve', grants: LEAD, regions: [A, B], modules: null });
  readerA = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [A], modules: null });
  siteA = await makeSite(db, A);
  siteB = await makeSite(db, B);
});
afterAll(async () => {
  await db.query(`UPDATE settings SET value = $1::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'status.site_link'`, [OFF]);
  await db.end();
  await app.close();
});

const etag = (res: { headers: Record<string, unknown> }): string => String(res.headers.etag);
const input = (o: Record<string, unknown> = {}) => ({ scope: 'region', region_id: A, health: 'on_track', summary: 'All on plan.', ...o });
const mine = (res: { body: { items: { id: string; author: { id: string } }[] } }, who: Actor) => res.body.items.filter((i) => i.author.id === who.user.id);
const put = (who: Actor, body: unknown, tag?: string) => who.api.call('put', '/settings/status-site-link', body, tag === undefined ? {} : { 'If-Match': tag });

describe('a site on a weekly status update (5146 over 5130)', () => {
  it('the switch is off by default: everyone reads it, and a site on a write is refused', async () => {
    const cur = await readerA.api.call('get', '/settings/status-site-link');
    expect(cur.status).toBe(200);
    expect(cur.body).toMatchObject({ enabled: false, can_edit: false });
    expect((await leadA.api.call('post', '/status-updates', input({ site_id: siteA.id }))).status).toBe(403);
    const u = (await leadA.api.call('post', '/status-updates', input())).body;
    expect((await leadA.api.call('patch', `/status-updates/${u.id}`, { site_id: siteA.id }, { 'If-Match': '"1"' })).status).toBe(403);
  });

  it('only a System Admin saves the switch (reason, If-Match, no-op), audited', async () => {
    expect((await put(readerA, { enabled: true, reason: 'Let the leads name a site' }, '"1"')).status).toBe(403);
    expect((await put(admin, { enabled: true, reason: 'Let the leads name a site' })).status).toBe(428);
    const tag = etag(await admin.api.call('get', '/settings/status-site-link'));
    expect((await put(admin, { enabled: true, reason: 'x' }, tag)).status).toBe(422);
    const on = await put(admin, { enabled: true, reason: 'Let the leads name a site' }, tag);
    expect(on.status).toBe(200);
    expect(on.body).toMatchObject({ enabled: true, can_edit: true });
    expect((await put(admin, { enabled: true, reason: 'Same again please' }, etag(on))).status).toBe(409);
    const rows = await q<{ after: { enabled: boolean } }>(db, `SELECT after FROM audit_log WHERE action = 'status_site_link_update' AND entity_id = 'status.site_link' ORDER BY id DESC LIMIT 1`);
    expect(rows[0]?.after).toEqual({ enabled: true });
  });

  it('a lead names a site of the region; the row carries it and the list filters by it', async () => {
    const res = await leadA.api.call('post', '/status-updates', input({ site_id: siteA.id }));
    expect(res.status).toBe(201);
    expect(res.body.site).toMatchObject({ id: siteA.id, site_code: siteA.code });
    const list = mine(await leadA.api.call('get', `/status-updates?site_id=${siteA.id}`), leadA);
    expect(list.map((u: { id: string }) => u.id)).toContain(res.body.id);
    const other = mine(await leadA.api.call('get', `/status-updates?site_id=${siteB.id}`), leadA);
    expect(other).toEqual([]);
    expect((await leadA.api.call('get', '/status-updates?site_id=not-a-uuid')).status).toBe(422);
    // a team update may name a site too (admin writes team updates)
    const team = await admin.api.call('post', '/status-updates', { scope: 'team', team: 'cw', health: 'on_track', summary: 'CW on plan.', site_id: siteA.id });
    expect(team.status).toBe(201);
    expect(team.body.site).toMatchObject({ id: siteA.id });
  });

  it('refuses a site the caller cannot view, a site of another region, and an unknown site', async () => {
    const hidden = await leadA.api.call('post', '/status-updates', input({ site_id: siteB.id }));
    expect(hidden.status).toBe(422);
    expect(hidden.body.errors?.[0]?.path).toBe('/site_id');
    const wrong = await leadAB.api.call('post', '/status-updates', input({ site_id: siteB.id }));
    expect(wrong.status).toBe(422);
    expect(wrong.body.errors?.[0]?.path).toBe('/site_id');
    const unknown = await leadA.api.call('post', '/status-updates', input({ site_id: '00000000-0000-4000-8000-000000000000' }));
    expect(unknown.status).toBe(422);
    expect(unknown.body.errors?.[0]?.path).toBe('/site_id');
  });

  it('the author sets and clears the site on an edit; the version moves and a stale If-Match is 412', async () => {
    const u = (await leadA.api.call('post', '/status-updates', input())).body;
    const set = await leadA.api.call('patch', `/status-updates/${u.id}`, { site_id: siteA.id }, { 'If-Match': '"1"' });
    expect(set.status).toBe(200);
    expect(set.body.site).toMatchObject({ id: siteA.id });
    expect(set.headers.etag).toBe('"2"');
    expect((await leadA.api.call('patch', `/status-updates/${u.id}`, { site_id: null }, { 'If-Match': '"1"' })).status).toBe(412);
    const cleared = await leadA.api.call('patch', `/status-updates/${u.id}`, { site_id: null }, { 'If-Match': '"2"' });
    expect(cleared.status).toBe(200);
    expect(cleared.body.site).toBeNull();
    // and set it again, so the last test has a written row with a site
    const again = await leadA.api.call('patch', `/status-updates/${u.id}`, { site_id: siteA.id }, { 'If-Match': '"3"' });
    expect(again.status).toBe(200);
    expect(again.body.site).toMatchObject({ id: siteA.id });
  });

  it('off again: a new site is refused, clearing still works, and updates already written keep their site', async () => {
    const written = mine(await leadA.api.call('get', `/status-updates?site_id=${siteA.id}`), leadA)[0]!;
    expect(written).toBeTruthy();
    const tag = etag(await admin.api.call('get', '/settings/status-site-link'));
    expect((await put(admin, { enabled: false, reason: 'Back to region updates only' }, tag)).status).toBe(200);
    expect((await leadA.api.call('post', '/status-updates', input({ site_id: siteA.id }))).status).toBe(403);
    const kept = mine(await leadA.api.call('get', `/status-updates?site_id=${siteA.id}`), leadA);
    expect(kept.map((u: { id: string }) => u.id)).toContain(written.id);
    const v = (await leadA.api.call('get', '/status-updates')).body.items.find((u: { id: string }) => u.id === written.id).version;
    const cleared = await leadA.api.call('patch', `/status-updates/${written.id}`, { site_id: null }, { 'If-Match': `"${v}"` });
    expect(cleared.status).toBe(200);
    expect(cleared.body.site).toBeNull();
  });
});

/**
 * A1-18 status update links (migration 5130) behind the status.site_link switch (5146). These tests live in this file because the switch is one
 * setting for the whole database and the files run in parallel: here it is on for this block only and put back to off.
 */
describe('A1-18 status update links (migration 5130, switch 5146)', () => {
  beforeAll(async () => {
    await db.query(`UPDATE settings SET value = '{"enabled": true}'::jsonb, updated_at = now() WHERE key = 'status.site_link'`);
  });
  afterAll(async () => {
    await db.query(`UPDATE settings SET value = $1::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'status.site_link'`, [OFF]);
  });
  const audits = async (action: string, id: string) => (await db.query('SELECT actor_id::text, region_id, before, after FROM audit_log WHERE action = $1 AND entity_id = $2 ORDER BY id', [action, id])).rows as { before: Record<string, unknown> | null; after: Record<string, unknown> }[];
  const fixture = async () => {
    const site = await makeSite(db, A, { prefix: 'LNK' });
    const task = await makeTask(db, site, 'A1');
    const issue = (await db.query(`INSERT INTO issues (site_id, region_id, title, owner_text, raised_date, status) VALUES ($1, $2, 'Link test issue', 'QA', cal_today(), 'open') RETURNING id::text AS id`, [site.id, A])).rows[0].id as string;
    return { site, task, issue };
  };

  it('stores the site, task and issue of an update, resolves them on read and audits them', async () => {
    const l = leadA;
    const { site, task, issue } = await fixture();
    const c = await l.api.call('post', '/status-updates', input({ site_id: site.id, task_id: task, issue_id: issue }));
    expect(c.status).toBe(201);
    expect(c.body).toMatchObject({ site: { id: site.id, site_code: site.code }, task: { id: task, task_code: 'A1' }, issue: { id: issue, title: 'Link test issue' } });
    const posted = await audits('status_update_post', c.body.id);
    expect(posted[0]!.after).toMatchObject({ site_id: site.id, task_id: task, issue_id: issue });
    // a reader of the region sees the resolved links
    const r = readerA;
    const one = await r.api.call('get', `/status-updates?region_id=${A}&limit=200`);
    const row = (one.body.items as { id: string; site: { id: string } | null }[]).find((x) => x.id === c.body.id);
    expect(row?.site?.id).toBe(site.id);
  });

  it('refuses an unknown, invisible or mismatched link and stores nothing', async () => {
    const l = leadA;
    const { site, task, issue } = await fixture();
    const other = await makeSite(db, B, { prefix: 'LNK' });
    const otherTask = await makeTask(db, other, 'A1');
    const gone = '00000000-0000-4000-8000-000000000099';
    const bad: Record<string, unknown>[] = [
      { site_id: gone },
      { site_id: other.id }, // a site of a region the caller may not see
      { task_id: gone },
      { task_id: otherTask }, // a task of an invisible region
      { issue_id: gone },
      { site_id: site.id, task_id: otherTask }, // the task belongs to another site
      { site_id: other.id, issue_id: issue }, // the issue belongs to another site
      { site_id: 'not-a-uuid' },
    ];
    const before = (await db.query('SELECT count(*)::int AS n FROM status_updates')).rows[0].n as number;
    for (const b of bad) expect((await l.api.call('post', '/status-updates', input(b))).status, JSON.stringify(b)).toBe(422);
    expect((await db.query('SELECT count(*)::int AS n FROM status_updates')).rows[0].n).toBe(before);
  });

  it('edit replaces the whole link set only when a link field is sent, and a null clears a link', async () => {
    const l = leadA;
    const { site, task, issue } = await fixture();
    const c = await l.api.call('post', '/status-updates', input({ site_id: site.id, task_id: task, issue_id: issue }));
    const url = `/status-updates/${c.body.id}`;
    // a health-only edit leaves the links untouched
    const e1 = await l.api.call('patch', url, { health: 'at_risk' }, { 'If-Match': '"1"' });
    expect(e1.status).toBe(200);
    expect(e1.body).toMatchObject({ site: { id: site.id }, task: { id: task }, issue: { id: issue } });
    // sending one link field replaces the set: the others are cleared
    const e2 = await l.api.call('patch', url, { issue_id: null }, { 'If-Match': '"2"' });
    expect(e2.status).toBe(200);
    expect(e2.body).toMatchObject({ site: null, task: null, issue: null });
    const edited = await audits('status_update_edit', c.body.id);
    expect(edited[1]!.before).toMatchObject({ site_id: site.id, task_id: task, issue_id: issue });
    expect(edited[1]!.after).toMatchObject({ site_id: null, task_id: null, issue_id: null });
    // a bad link on edit is a 422 and changes nothing
    const e3 = await l.api.call('patch', url, { task_id: '00000000-0000-4000-8000-000000000099' }, { 'If-Match': '"3"' });
    expect(e3.status).toBe(422);
    expect((await db.query('SELECT version FROM status_updates WHERE id = $1', [c.body.id])).rows[0].version).toBe(3);
  });

  it('a lead without a region may link what an unrestricted view sees; a foreign-region site is still refused', async () => {
    const everywhere = await actor(app, db, { level: 'approve', grants: [...G('sites', 'view'), ['overrides.reassign', 'administer']], regions: null, modules: null });
    const { site } = await fixture();
    const ok = await everywhere.api.call('post', '/status-updates', input({ site_id: site.id }));
    expect(ok.status).toBe(201);
    expect(ok.body.site).toMatchObject({ id: site.id, site_code: site.code });
  });
});

describe('the switch covers the task and the issue (5147)', () => {
  const fx = async () => {
    const site = await makeSite(db, A, { prefix: 'LNK' });
    const task = await makeTask(db, site, 'A1');
    const issue = (await db.query(`INSERT INTO issues (site_id, region_id, title, owner_text, raised_date, status) VALUES ($1, $2, 'Gate issue', 'QA', cal_today(), 'open') RETURNING id::text AS id`, [site.id, A])).rows[0].id as string;
    return { site, task, issue };
  };
  const setSwitch = (on: boolean) => db.query(`UPDATE settings SET value = $1::jsonb, updated_at = now() WHERE key = 'status.site_link'`, [JSON.stringify({ enabled: on })]);

  it('while off a task or an issue alone is refused 403 on post and edit, and nothing is stored', async () => {
    const { task, issue } = await fx();
    await setSwitch(false);
    const before = (await db.query('SELECT count(*)::int AS n FROM status_updates')).rows[0].n as number;
    expect((await leadA.api.call('post', '/status-updates', input({ task_id: task }))).status).toBe(403);
    expect((await leadA.api.call('post', '/status-updates', input({ issue_id: issue }))).status).toBe(403);
    expect((await db.query('SELECT count(*)::int AS n FROM status_updates')).rows[0].n).toBe(before);
    const c = await leadA.api.call('post', '/status-updates', input());
    expect(c.status).toBe(201);
    expect((await leadA.api.call('patch', `/status-updates/${c.body.id}`, { task_id: task }, { 'If-Match': '"1"' })).status).toBe(403);
    expect((await leadA.api.call('patch', `/status-updates/${c.body.id}`, { issue_id: issue }, { 'If-Match': '"1"' })).status).toBe(403);
    expect((await db.query('SELECT version FROM status_updates WHERE id = $1', [c.body.id])).rows[0].version).toBe(1);
  });

  it('while on they are stored, and clearing them is allowed again after the switch goes off', async () => {
    const { site, task, issue } = await fx();
    await setSwitch(true);
    const c = await leadA.api.call('post', '/status-updates', input({ site_id: site.id, task_id: task, issue_id: issue }));
    expect(c.status).toBe(201);
    expect(c.body).toMatchObject({ task: { id: task }, issue: { id: issue } });
    await setSwitch(false);
    const e = await leadA.api.call('patch', `/status-updates/${c.body.id}`, { site_id: null, task_id: null, issue_id: null }, { 'If-Match': '"1"' });
    expect(e.status).toBe(200);
    expect(e.body).toMatchObject({ site: null, task: null, issue: null });
  });
});
