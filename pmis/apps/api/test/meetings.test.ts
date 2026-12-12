import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Api, loggedIn, makeAdmin, makeUser, startApp, superDb, TestUser } from './helpers';

// M3 (migration 2120, contract 0.15.2120): meetings in Connect behind the meetings.features switch - create, RSVP, update,
// cancel, minutes, decisions, link-task, the settings door, availability status. OFF by default. Stacked on M2 (2110).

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

interface Trio { a: TestUser; b: TestUser; c: TestUser; aApi: Api; bApi: Api; cApi: Api }
async function trio(): Promise<Trio> {
  const a = await makeUser(db, { assigned: true });
  const b = await makeUser(db, { assigned: true });
  const c = await makeUser(db, { assigned: true });
  return { a, b, c, aApi: await loggedIn(app, a), bApi: await loggedIn(app, b), cApi: await loggedIn(app, c) };
}

const MEETINGS_ON = { enabled: true, allow_join_links: true, allow_maybe: true, minutes_edit: 'organizer' };
const meetingsOn = (over: Record<string, unknown> = {}) =>
  db.query(`UPDATE settings SET value = $1::jsonb, updated_at = now() WHERE key = 'meetings.features'`, [JSON.stringify({ ...MEETINGS_ON, ...over })]);
const meetingsOff = () => db.query(`UPDATE settings SET value = '{"enabled": false}'::jsonb, updated_at = now() WHERE key = 'meetings.features'`);
const PRES_ON = { enabled: true, away_after_minutes: 10, offline_grace_seconds: 60, default_visibility: 'organization', show_last_seen: false };
const presOn = () => db.query(`UPDATE settings SET value = $1::jsonb, updated_at = now() WHERE key = 'connect.features.presence'`, [JSON.stringify(PRES_ON)]);
const presOff = () => db.query(`UPDATE settings SET value = '{"enabled": false}'::jsonb, updated_at = now() WHERE key = 'connect.features.presence'`);

const START = '2027-02-02T09:00:00Z', END = '2027-02-02T10:00:00Z';
const createMeeting = async (api: Api, participants: { user_id: string }[], over: Record<string, unknown> = {}) => {
  const r = await api.call('post', '/meetings', { title: 'Delivery sync', body: 'Weekly', starts_at: START, ends_at: END, provider: 'zoom', join_url: 'https://zoom.example.test/j/9', participants, ...over });
  expect(r.status).toBe(201);
  return r.body as { id: string; version: number; participants: { user: { id: string }; role: string; rsvp: string }[] };
};

describe('the meetings.features switch (M3)', () => {
  it('is off by default: creating a meeting is refused, the features read shows enabled false', async () => {
    await meetingsOff();
    const t = await trio();
    expect((await t.aApi.call('get', '/meetings/features')).body.enabled).toBe(false);
    const r = await t.aApi.call('post', '/meetings', { title: 'Off', starts_at: START, ends_at: END, participants: [{ user_id: t.b.id }] });
    expect(r.status).toBe(403);
    await meetingsOn();
  });

  it('creates a meeting with a join link; invitees are notified; a stranger cannot read it', async () => {
    await meetingsOn();
    const t = await trio();
    const none = await t.aApi.call('post', '/meetings', { title: 'Nobody else', starts_at: START, ends_at: END, participants: [] });
    expect(none.status).toBe(422);
    const http = await t.aApi.call('post', '/meetings', { title: 'Bad link', starts_at: START, ends_at: END, provider: 'zoom', join_url: 'http://insecure.example.test', participants: [{ user_id: t.b.id }] });
    expect(http.status).toBe(422);
    const m = await createMeeting(t.aApi, [{ user_id: t.b.id }]);
    expect(m.participants.find((p) => p.user.id === t.a.id)?.rsvp).toBe('yes');
    const invited = await db.query(`SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND kind = 'meeting_invite'`, [t.b.id]);
    expect(invited.rows[0]!.n).toBe(1);
    expect((await t.cApi.call('get', `/meetings/${m.id}`)).status).toBe(404);
    const listB = await t.bApi.call('get', '/meetings');
    expect((listB.body.items as { id: string }[]).some((x) => x.id === m.id)).toBe(true);
    const listC = await t.cApi.call('get', '/meetings');
    expect((listC.body.items as { id: string }[]).some((x) => x.id === m.id)).toBe(false);
  });

  it('list filters by site_id (M11): only the meetings of that site, still caller-scoped; a bad id is 400', async () => {
    await meetingsOn();
    const t = await trio();
    const code = `MT${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
    const wf = await db.query('SELECT id FROM workflow_definitions WHERE version = 1');
    const site = await db.query(
      `INSERT INTO sites (site_code, owner_site_id, name, region_id, workflow_version_id, delivery_scenario, overall_status, scope_tower_erection, updated_at)
       VALUES ($1, $2, $3, 6, $4, 'new_build', 'not_started'::"OverallStatus", 'yes', now()) RETURNING id`,
      [code, `OWN-${code}`, `Site ${code}`, wf.rows[0].id],
    );
    const siteId = site.rows[0]!.id as string;
    const atSite = await createMeeting(t.aApi, [{ user_id: t.b.id }], { site_id: siteId, title: 'At the site' });
    await createMeeting(t.aApi, [{ user_id: t.b.id }], { title: 'Elsewhere' });
    const filtered = await t.bApi.call('get', `/meetings?site_id=${siteId}`);
    const ids = (filtered.body.items as { id: string }[]).map((x) => x.id);
    expect(ids).toContain(atSite.id);
    expect(ids).toHaveLength(1);
    expect((await t.cApi.call('get', `/meetings?site_id=${siteId}`)).body.items).toHaveLength(0);
    expect((await t.aApi.call('get', '/meetings?site_id=not-a-uuid')).status).toBe(400);
  });

  it('RSVP: an invitee answers, the organizer is notified; maybe honours allow_maybe', async () => {
    await meetingsOn();
    const t = await trio();
    const m = await createMeeting(t.aApi, [{ user_id: t.b.id }]);
    const no = await t.bApi.call('post', `/meetings/${m.id}/respond`, { rsvp: 'no' });
    expect(no.status).toBe(200);
    const told = await db.query(`SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND kind = 'meeting_rsvp'`, [t.a.id]);
    expect(told.rows[0]!.n).toBe(1);
    await meetingsOn({ allow_maybe: false });
    const maybe = await t.bApi.call('post', `/meetings/${m.id}/respond`, { rsvp: 'maybe' });
    expect(maybe.status).toBe(422);
    await meetingsOn();
  });

  it('the organizer updates with If-Match and cancels; a participant cannot; a cancelled meeting stays cancelled', async () => {
    await meetingsOn();
    const t = await trio();
    const m = await createMeeting(t.aApi, [{ user_id: t.b.id }]);
    const noTag = await t.aApi.call('patch', `/meetings/${m.id}`, { title: 'No tag', starts_at: START, ends_at: END });
    expect(noTag.status).toBe(428);
    const notOrg = await t.bApi.call('patch', `/meetings/${m.id}`, { title: 'Not mine', starts_at: START, ends_at: END }, { 'If-Match': `"${m.version}"` });
    expect(notOrg.status).toBe(403);
    const ok = await t.aApi.call('patch', `/meetings/${m.id}`, { title: 'Delivery sync (moved)', starts_at: START, ends_at: END, provider: 'zoom', join_url: 'https://zoom.example.test/j/9' }, { 'If-Match': `"${m.version}"` });
    expect(ok.status).toBe(200);
    const stale = await t.aApi.call('patch', `/meetings/${m.id}`, { title: 'Stale', starts_at: START, ends_at: END }, { 'If-Match': `"${m.version}"` });
    expect(stale.status).toBe(412);
    const cancelByB = await t.bApi.call('post', `/meetings/${m.id}/cancel`, {});
    expect(cancelByB.status).toBe(403);
    const cancelled = await t.aApi.call('post', `/meetings/${m.id}/cancel`, { reason: 'Postponed' });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.status).toBe('cancelled');
    const after = await t.aApi.call('patch', `/meetings/${m.id}`, { title: 'Again', starts_at: START, ends_at: END }, { 'If-Match': `"${cancelled.body.version}"` });
    expect(after.status).toBe(403);
  });

  it('minutes: the organizer writes; a participant only while minutes_edit = participants', async () => {
    await meetingsOn();
    const t = await trio();
    const m = await createMeeting(t.aApi, [{ user_id: t.b.id }]);
    const byB = await t.bApi.call('put', `/meetings/${m.id}/minutes`, { minutes: 'B writes' }, { 'If-Match': `"${m.version}"` });
    expect(byB.status).toBe(403);
    const byA = await t.aApi.call('put', `/meetings/${m.id}/minutes`, { minutes: 'Agreed the order.' }, { 'If-Match': `"${m.version}"` });
    expect(byA.status).toBe(200);
    expect(byA.body.minutes_by.id).toBe(t.a.id);
    await meetingsOn({ minutes_edit: 'participants' });
    const one = await t.aApi.call('get', `/meetings/${m.id}`);
    const byB2 = await t.bApi.call('put', `/meetings/${m.id}/minutes`, { minutes: 'B adds a line.' }, { 'If-Match': `"${one.body.version}"` });
    expect(byB2.status).toBe(200);
    await meetingsOn();
  });

  it('decisions: a participant records one; linking an unknown task is refused; a stranger cannot add', async () => {
    await meetingsOn();
    const t = await trio();
    const m = await createMeeting(t.aApi, [{ user_id: t.b.id }]);
    const byC = await t.cApi.call('post', `/meetings/${m.id}/decisions`, { body: 'Not a participant' });
    expect(byC.status).toBe(404);
    const add = await t.bApi.call('post', `/meetings/${m.id}/decisions`, { body: 'Region 2 goes first' });
    expect(add.status).toBe(201);
    const decision = (add.body.decisions as { id: string; body: string }[])[0]!;
    expect(decision.body).toBe('Region 2 goes first');
    const unknown = await t.bApi.call('post', `/meetings/decisions/${decision.id}/task`, { task_id: crypto.randomUUID() });
    expect([404, 422]).toContain(unknown.status);
  });

  it('settings: admin-only write with reason, If-Match and audit', async () => {
    await meetingsOn();
    const adminUser = await makeAdmin(db);
    const admin = await loggedIn(app, adminUser);
    await admin.stepUp(adminUser.password);
    const cur = await admin.call('get', '/settings/meetings-features');
    expect(cur.status).toBe(200);
    expect(cur.body.can_edit).toBe(true);
    const tag = cur.headers['etag'] as string;
    expect(tag).toBeTruthy();
    expect((await admin.call('put', '/settings/meetings-features', { reason: 'Disallow maybe', value: { allow_maybe: false } })).status).toBe(428);
    const noReason = await admin.call('put', '/settings/meetings-features', { value: { allow_maybe: false } }, { 'If-Match': tag });
    expect(noReason.status).toBe(422);
    const ok = await admin.call('put', '/settings/meetings-features', { reason: 'Disallow maybe answers', value: { allow_maybe: false } }, { 'If-Match': tag });
    expect(ok.status).toBe(200);
    expect(ok.body.allow_maybe).toBe(false);
    const stale = await admin.call('put', '/settings/meetings-features', { reason: 'A stale write is refused', value: { allow_maybe: true } }, { 'If-Match': tag });
    expect(stale.status).toBe(412);
    const audited = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'meetings_features_update'`);
    expect(audited.rows[0]!.n).toBeGreaterThan(0);
    const plain = await makeUser(db, { assigned: true });
    const plainApi = await loggedIn(app, plain);
    const ro = await plainApi.call('get', '/settings/meetings-features');
    expect(ro.body.can_edit).toBe(false);
    await meetingsOn();
  });

  it('availability status: set mine, read others; an expired until reads as available', async () => {
    await meetingsOn();
    await presOn(); // 8072: presence_set needs the presence switch on, not only meetings.features
    const t = await trio();
    const set = await t.aApi.call('put', '/me/presence', { status: 'dnd', message: 'In the field', until: '2027-01-01T00:00:00Z' });
    expect(set.status).toBe(204);
    const read = await t.bApi.call('get', `/meetings/presence?users=${t.a.id},${t.c.id}`);
    expect(read.body[t.a.id].status).toBe('dnd');
    expect(read.body[t.a.id].message).toBe('In the field');
    // 8072: a never-active user reads Away (presence_of derives from activity; only a held Busy/DND or recent activity reads otherwise).
    expect(read.body[t.c.id].status).toBe('away');
    // 8072: presence_set refuses an until in the past ('the clear-after time is in the past'), so an expired hold is
    // set up directly in user_presence; presence_of then derives from activity (recently active reads available).
    await db.query(`UPDATE user_presence SET status = 'busy', until = '2020-01-01T00:00:00Z' WHERE user_id = $1`, [t.a.id]);
    const expired = await t.bApi.call('get', `/meetings/presence?users=${t.a.id}`);
    expect(expired.body[t.a.id].status).toBe('available');
    const bad = await t.aApi.call('put', '/me/presence', { status: 'sleeping' });
    expect(bad.status).toBe(422);
    await presOff();
  });
});
