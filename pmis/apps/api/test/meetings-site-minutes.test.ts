import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggedIn, makeUser, startApp, superDb } from './helpers';
import { actor } from './wf-helpers';

// 2121 (owner decision 2026-12-03): any site viewer reads the minutes of the meetings of a site they can view, and every
// site-level read writes one audit_log row. The RLS of 2120 is unchanged: the ordinary reads stay participant-only and the
// site-level reads go through the audited doors only.

let app: NestExpressApplication;
let db: Pg;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  // Leave the switch as the seed left it: files that assume the off default (settings-guard-m-series.test.ts) run after this one.
  await meetingsOff().catch(() => undefined);
  await app.close();
  await db.end();
});

const START = '2027-02-02T09:00:00Z', END = '2027-02-02T10:00:00Z';
const meetingsOn = () =>
  db.query(`UPDATE settings SET value = $1::jsonb, updated_at = now() WHERE key = 'meetings.features'`,
    [JSON.stringify({ enabled: true, allow_join_links: true, allow_maybe: true, minutes_edit: 'organizer' })]);
const meetingsOff = () => db.query(`UPDATE settings SET value = '{"enabled": false}'::jsonb, updated_at = now() WHERE key = 'meetings.features'`);

async function siteWithMeeting() {
  const a = await makeUser(db, { assigned: true });
  const b = await makeUser(db, { assigned: true });
  const aApi = await loggedIn(app, a);
  const wf = await db.query('SELECT id FROM workflow_definitions WHERE version = 1');
  const code = `MS${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
  const site = await db.query(
    `INSERT INTO sites (site_code, owner_site_id, name, region_id, workflow_version_id, delivery_scenario, overall_status, scope_tower_erection, updated_at)
     VALUES ($1, $2, $3, 6, $4, 'new_build', 'not_started'::"OverallStatus", 'yes', now()) RETURNING id`,
    [code, `OWN-${code}`, `Site ${code}`, wf.rows[0].id]);
  const siteId = site.rows[0]!.id as string;
  const made = await aApi.call('post', '/meetings', { title: 'Delivery sync', body: 'Weekly', site_id: siteId, starts_at: START, ends_at: END, provider: 'none', participants: [{ user_id: b.id }] });
  expect(made.status).toBe(201);
  const { id: mid, version } = made.body as { id: string; version: number };
  const mins = await aApi.call('put', `/meetings/${mid}/minutes`, { minutes: 'Agreed the rollout order.' }, { 'If-Match': `"${version}"` });
  expect(mins.status).toBe(200);
  return { a, b, aApi, siteId, mid };
}

describe('the site-level minutes read (2121)', () => {
  it('a site viewer who does not attend lists the meetings of the site and reads the minutes; both reads are audited', async () => {
    await meetingsOn();
    const { siteId, mid, b } = await siteWithMeeting();
    const viewer = await makeUser(db, { assigned: true }); // all-regions view, not a participant
    const vApi = await loggedIn(app, viewer);

    const list = await vApi.call('get', `/meetings/site/${siteId}/minutes`);
    expect(list.status).toBe(200);
    const items = list.body.items as { id: string; title: string; mine: boolean; has_minutes: boolean }[];
    const row = items.find((x) => x.id === mid);
    expect(row).toBeDefined();
    expect(row!.mine).toBe(false);
    expect(row!.has_minutes).toBe(true);
    const listAudit = await db.query(
      `SELECT count(*)::int AS n FROM audit_log WHERE action = 'meeting_minutes_site_list' AND entity_id = $1 AND actor_id = $2`, [siteId, viewer.id]);
    expect(listAudit.rows[0]!.n).toBe(1);

    const view = await vApi.call('get', `/meetings/${mid}/site-view`);
    expect(view.status).toBe(200);
    expect(view.body.minutes).toBe('Agreed the rollout order.');
    expect(view.body.participants).toBeUndefined(); // participants and decisions stay participant-only
    expect(view.body.decisions).toBeUndefined();
    const readAudit = await db.query(
      `SELECT count(*)::int AS n FROM audit_log WHERE action = 'meeting_minutes_site_read' AND entity_id = $1 AND actor_id = $2`, [mid, viewer.id]);
    expect(readAudit.rows[0]!.n).toBe(1);

    const mine = await (await loggedIn(app, b)).call('get', `/meetings/site/${siteId}/minutes`);
    expect((mine.body.items as { id: string; mine: boolean }[]).find((x) => x.id === mid)!.mine).toBe(true);
  });

  it('the caller-scoped reads are unchanged: a non-participant still cannot read the meeting the ordinary way', async () => {
    await meetingsOn();
    const { mid } = await siteWithMeeting();
    const viewer = await makeUser(db, { assigned: true });
    const vApi = await loggedIn(app, viewer);
    expect((await vApi.call('get', `/meetings/${mid}`)).status).toBe(404);
    const list = await vApi.call('get', `/meetings?site_id=${(await db.query('SELECT site_id::text FROM connect_meetings WHERE id = $1', [mid])).rows[0]!.site_id}`);
    expect((list.body.items as { id: string }[]).some((x) => x.id === mid)).toBe(false);
  });

  it('a user whose regions do not cover the site cannot use the site-level read; no audit row is written', async () => {
    await meetingsOn();
    const { siteId, mid } = await siteWithMeeting();
    const outsider = await actor(app, db, { level: 'entry', regions: [4] });
    expect((await outsider.api.call('get', `/meetings/site/${siteId}/minutes`)).status).toBe(404);
    expect((await outsider.api.call('get', `/meetings/${mid}/site-view`)).status).toBe(404);
    const audit = await db.query(
      `SELECT count(*)::int AS n FROM audit_log WHERE action LIKE 'meeting_minutes_site_%' AND actor_id = $1`, [outsider.user.id]);
    expect(audit.rows[0]!.n).toBe(0);
  });

  it('the module switch gates the site-level read too (403 while off)', async () => {
    await meetingsOn();
    const { siteId } = await siteWithMeeting();
    await meetingsOff();
    const viewer = await makeUser(db, { assigned: true });
    const vApi = await loggedIn(app, viewer);
    expect((await vApi.call('get', `/meetings/site/${siteId}/minutes`)).status).toBe(403);
    await meetingsOn();
  });
});
