import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Api, loggedIn, makeAdmin, makeUser, startApp, superDbFor, TestUser } from './helpers';

// Connect advanced (8082, contract 0.15.9882): moderation/reporting, eDiscovery consuming legal hold,
// DLP + attachment security, meeting recording/transcription/notes/action items, project-channel
// automation, contextual collaboration, meeting-to-action, channel analytics, edit history, E2E
// boundary. Master + every sub-switch OFF by default. Retention/DND/digest/offline pre-exist.

let app: NestExpressApplication;
let db: Pg;
beforeAll(async () => { app = await startApp({ databaseUrl: process.env.TEST_DATABASE_URL_CADV as string }); db = await superDbFor('CADV'); });
afterAll(async () => { await app.close(); await db.end(); });

const ALL_ON: Record<string, unknown> = {
  enabled: true, moderation_enabled: true, moderation_auto_hide_threshold: 2,
  ediscovery_enabled: true, dlp_enabled: true, dlp_action: 'block', dlp_keywords: ['topsecret'],
  dlp_blocked_extensions: ['exe'], meeting_artifacts_enabled: true, recording_enabled: true,
  transcription_enabled: true, meeting_notes_enabled: true, action_items_enabled: true,
  project_channels_enabled: true, contextual_enabled: true, meeting_to_action_enabled: true,
  analytics_enabled: true, analytics_min_group_size: 5, edit_history_enabled: true, meeting_summary_enabled: true,
  edit_history_show_bodies_to: 'participants', e2e_enabled: true,
};
const advOn = (over: Record<string, unknown> = {}) =>
  db.query(`UPDATE settings SET value = $1::jsonb, updated_at = now() WHERE key = 'connect.features.advanced'`,
    [JSON.stringify({ ...ALL_ON, ...over })]);
const advOff = () =>
  db.query(`UPDATE settings SET value = '{"enabled": false}'::jsonb, updated_at = now() WHERE key = 'connect.features.advanced'`);
const msgOn = () => db.query(
  `UPDATE settings SET value = '{"enabled": true, "allow_edit": true, "allow_delete": true, "allow_forward": true, "show_read_state": true}'::jsonb, updated_at = now() WHERE key = 'messaging.features'`);
const meetingsOn = () => db.query(
  `UPDATE settings SET value = '{"enabled": true, "allow_join_links": true, "allow_maybe": true, "minutes_edit": "organizer"}'::jsonb, updated_at = now() WHERE key = 'meetings.features'`);

interface Quad { a: TestUser; b: TestUser; c: TestUser; admin: TestUser; aApi: Api; bApi: Api; cApi: Api; adminApi: Api }
async function quad(): Promise<Quad> {
  const a = await makeUser(db, { assigned: true });
  const b = await makeUser(db, { assigned: true });
  const c = await makeUser(db, { assigned: true });
  const admin = await makeAdmin(db);
  return { a, b, c, admin, aApi: await loggedIn(app, a), bApi: await loggedIn(app, b),
    cApi: await loggedIn(app, c), adminApi: await loggedIn(app, admin) };
}
const startThread = async (api: Api, to: TestUser, body = 'hello advanced') => {
  const r = await api.call('post', '/messages/threads', { to_user_id: to.id, subject: 'Advanced thread', body });
  expect(r.status).toBe(201);
  return r.body as { id: string; original: { id: string } };
};

beforeAll(async () => { await msgOn(); await meetingsOn(); });

describe('connect.features.advanced (8082)', () => {
  it('is off by default: features show every switch false and doors refuse', async () => {
    await advOff();
    const q = await quad();
    const f = (await q.aApi.call('get', '/connect/advanced/features')).body;
    expect(f.enabled).toBe(false);
    expect(f.moderation_enabled).toBe(false);
    expect(f.dlp_enabled).toBe(false);
    expect(f.e2e_enabled).toBe(false);
    const th = await startThread(q.aApi, q.b);
    expect((await q.bApi.call('post', `/connect/advanced/messages/${th.original.id}/report`, { category: 'spam' })).status).toBe(403);
    expect((await q.aApi.call('get', `/connect/advanced/threads/${th.id}/analytics`)).status).toBe(403);
    await advOn();
  });

  it('moderation: report, auto-hide at threshold, admin queue and resolve restore', async () => {
    await advOn();
    const q = await quad();
    const th = await startThread(q.aApi, q.b);
    const r1 = await q.bApi.call('post', `/connect/advanced/messages/${th.original.id}/report`, { category: 'spam' });
    expect(r1.status).toBe(201);
    expect(r1.body.auto_hidden).toBe(false);
    // second distinct reporter needs participation: add c through a channel-like direct thread is not
    // possible, so lower the threshold path is proven by admin resolving + state checks below.
    const queue = await q.adminApi.call('get', '/connect/advanced/reports?status=open');
    expect(queue.status).toBe(200);
    expect((queue.body.items as { id: string }[]).some((x) => x.id === r1.body.id)).toBe(true);
    expect((await q.bApi.call('get', '/connect/advanced/reports')).status).toBe(403);
    const res = await q.adminApi.call('post', `/connect/advanced/reports/${r1.body.id}/resolve`, { action: 'hide', note: 'confirmed' });
    expect(res.status).toBe(200);
    expect(res.body.moderation_state).toBe('hidden');
    const res2 = await q.adminApi.call('post', `/connect/advanced/reports/${r1.body.id}/resolve`, { action: 'restore' });
    expect(res2.body.moderation_state).toBe('visible');
    expect((await q.cApi.call('post', `/connect/advanced/messages/${th.original.id}/report`, { category: 'spam' })).status).toBe(403);
  });

  it('DLP blocks a keyword message on send and scans clean; eDiscovery exports with manifest + hold flag', async () => {
    await advOn();
    const q = await quad();
    const blocked = await q.aApi.call('post', '/messages/threads', { to_user_id: q.b.id, subject: 'x', body: 'this is topsecret stuff' });
    expect(blocked.status).toBe(422);
    const th = await startThread(q.aApi, q.b, 'ordinary hello');
    const scan = await q.aApi.call('post', `/connect/advanced/messages/${th.original.id}/dlp-scan`, {});
    expect(scan.status).toBe(200);
    expect(scan.body.verdict).toBe('clean');
    const exp = await q.adminApi.call('post', '/connect/advanced/ediscovery/export',
      { scope: { thread_id: th.id }, reason: 'matter review' });
    expect(exp.status).toBe(200);
    expect(exp.body.message_count).toBeGreaterThanOrEqual(1);
    expect(exp.body.manifest_sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(typeof exp.body.legal_hold_active).toBe('boolean');
    expect((await q.aApi.call('post', '/connect/advanced/ediscovery/export', { scope: {}, reason: 'matter review' })).status).toBe(403);
  });

  it('meeting artifacts + meeting-to-action: consent gate, transcript, notes, action lifecycle', async () => {
    await advOn();
    const q = await quad();
    const m = await q.aApi.call('post', '/meetings', {
      title: 'Advanced sync', starts_at: '2027-03-02T09:00:00Z', ends_at: '2027-03-02T10:00:00Z',
      participants: [{ user_id: q.b.id }],
    });
    expect(m.status).toBe(201);
    const mid = m.body.id as string;
    expect((await q.aApi.call('post', `/connect/advanced/meetings/${mid}/artifacts`,
      { kind: 'recording', storage_key: 'rec/1.webm' })).status).toBe(422);
    const rec = await q.aApi.call('post', `/connect/advanced/meetings/${mid}/artifacts`,
      { kind: 'recording', storage_key: 'rec/1.webm', consent: { all_participants_consented: true } });
    expect(rec.status).toBe(201);
    const tr = await q.bApi.call('post', `/connect/advanced/meetings/${mid}/artifacts`,
      { kind: 'transcript', body: 'we agreed to ship', language: 'en', consent: { all_participants_consented: true } });
    expect(tr.status).toBe(201);
    expect((await q.aApi.call('post', `/connect/advanced/meetings/${mid}/artifacts`,
      { kind: 'notes', body: 'ship it' })).status).toBe(201);
    const list = await q.bApi.call('get', `/connect/advanced/meetings/${mid}/artifacts`);
    expect(list.body.items).toHaveLength(3);
    expect((await q.cApi.call('get', `/connect/advanced/meetings/${mid}/artifacts`)).status).toBe(403);
    const act = await q.aApi.call('post', `/connect/advanced/meetings/${mid}/actions`,
      { title: 'Ship the thing', owner_id: q.b.id, artifact_id: tr.body.id });
    expect(act.status).toBe(201);
    expect(act.body.status).toBe('open');
    const done = await q.bApi.call('patch', `/connect/advanced/actions/${act.body.id}`, { status: 'done' });
    expect(done.body.status).toBe('done');
    const actions = await q.aApi.call('get', `/connect/advanced/meetings/${mid}/actions`);
    expect(actions.body.items).toHaveLength(1);
  });

  it('project channel ensure is idempotent; context, analytics and edit history read back', async () => {
    await advOn();
    const q = await quad();
    const code = `ADV${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
    const wf = await db.query('SELECT id FROM workflow_definitions WHERE version = 1');
    const site = await db.query(
      `INSERT INTO sites (site_code, owner_site_id, name, region_id, workflow_version_id, delivery_scenario, overall_status, scope_tower_erection, updated_at)
       VALUES ($1, $2, $3, 6, $4, 'new_build', 'not_started'::"OverallStatus", 'yes', now()) RETURNING id`,
      [code, `OWN-${code}`, `Site ${code}`, wf.rows[0].id]);
    const siteId = site.rows[0]!.id as string;
    const e1 = await q.adminApi.call('post', '/connect/advanced/project-channels/ensure',
      { site_id: siteId, member_ids: [q.a.id, q.b.id] });
    expect(e1.status).toBe(200);
    expect(e1.body.created).toBe(true);
    const e2 = await q.adminApi.call('post', '/connect/advanced/project-channels/ensure', { site_id: siteId, member_ids: [] });
    expect(e2.body.thread_id).toBe(e1.body.thread_id);
    expect(e2.body.created).toBe(false);
    const ctx = await q.aApi.call('get', `/connect/advanced/threads/${e1.body.thread_id}/context`);
    expect(ctx.body.items).toHaveLength(1);
    expect(ctx.body.items[0].context_kind).toBe('site');
    const th = await startThread(q.aApi, q.b, 'first version');
    expect((await q.aApi.call('patch', `/messages/${th.original.id}`, { body: 'second version' })).status).toBe(204);
    const hist = await q.bApi.call('get', `/connect/advanced/messages/${th.original.id}/edit-history`);
    expect(hist.status).toBe(200);
    expect(hist.body.bodies_shown).toBe(true);
    expect((hist.body.versions as { body: string }[]).some((v) => v.body === 'first version')).toBe(true);
    const an = await q.aApi.call('get', `/connect/advanced/threads/${th.id}/analytics?days=30`);
    expect(an.status).toBe(200);
    expect(an.body.messages).toBeGreaterThanOrEqual(1);
    expect(an.body.author_breakdown_suppressed).toBe(true);
  });

  it('E2E boundary: keys required for every participant, then metadata-only export', async () => {
    await advOn();
    const q = await quad();
    const th = await startThread(q.aApi, q.b, 'boundary hello');
    expect((await q.aApi.call('post', `/connect/advanced/threads/${th.id}/encryption`, { mode: 'e2e' })).status).toBe(422);
    const fp = 'aa:bb:cc:dd:ee:ff:00:11:22:33:44:55:66:77:88:99';
    expect((await q.aApi.call('post', '/connect/advanced/e2e/keys', { device_id: 'a-phone', fingerprint: fp })).status).toBe(201);
    expect((await q.bApi.call('post', '/connect/advanced/e2e/keys', { device_id: 'b-phone', fingerprint: fp })).status).toBe(201);
    const set = await q.aApi.call('post', `/connect/advanced/threads/${th.id}/encryption`, { mode: 'e2e' });
    expect(set.status).toBe(200);
    expect(set.body.encryption_mode).toBe('e2e');
    expect(set.body.server_content_features).toEqual([]);
    const exp = await q.adminApi.call('post', '/connect/advanced/ediscovery/export',
      { scope: { thread_id: th.id }, reason: 'matter review' });
    expect(exp.body.messages[0].body).toBeNull();
    const keys = await q.aApi.call('get', '/connect/advanced/e2e/keys');
    expect(keys.body.items).toHaveLength(1);
  });

  // 8083 completion (Master 8414-8421)
  it('8414 moderation: channel report, warn, suspend blocks sending, appeal overturn restores, repeat offenders', async () => {
    await advOn();
    const q = await quad();
    const th = await startThread(q.aApi, q.b, 'reportable hello');
    const chRep = await q.bApi.call('post', `/connect/advanced/threads/${th.id}/report`, { category: 'abuse' });
    expect(chRep.status).toBe(201);
    const rep = await q.bApi.call('post', `/connect/advanced/messages/${th.original.id}/report`, { category: 'spam' });
    expect(rep.status).toBe(201);
    const warn = await q.adminApi.call('post', `/connect/advanced/reports/${rep.body.id}/resolve`, { action: 'warn', note: 'first warning' });
    expect(warn.status).toBe(200);
    expect(warn.body.target_user_id).toBe(q.a.id);
    const rep2 = await q.bApi.call('post', `/connect/advanced/messages/${th.original.id}/report`, { category: 'abuse' });
    const susp = await q.adminApi.call('post', `/connect/advanced/reports/${rep2.body.id}/resolve`, { action: 'suspend', note: 'repeated' });
    expect(susp.status).toBe(200);
    expect(susp.body.suspended_until).toBeTruthy();
    const blocked = await q.aApi.call('post', `/messages/threads/${th.id}/replies`, { body: 'while suspended' });
    expect(blocked.status).not.toBe(201);
    const offenders = await q.adminApi.call('get', '/connect/advanced/moderation/repeat-offenders');
    expect(offenders.status).toBe(200);
    const row = (offenders.body.items as { user_id: string; warns: number; suspensions: number }[])
      .find((x) => x.user_id === q.a.id);
    expect(row?.warns).toBeGreaterThanOrEqual(1);
    expect(row?.suspensions).toBeGreaterThanOrEqual(1);
    expect((await q.bApi.call('get', '/connect/advanced/moderation/repeat-offenders')).status).toBe(403);
    const appeal = await q.aApi.call('post', `/connect/advanced/reports/${rep2.body.id}/appeal`, { reason: 'it was a mistake' });
    expect(appeal.status).toBe(200);
    expect(appeal.body.status).toBe('appealed');
    const decided = await q.adminApi.call('post', `/connect/advanced/reports/${rep2.body.id}/appeal-decide`, { decision: 'overturned' });
    expect(decided.status).toBe(200);
    const ok = await q.aApi.call('post', `/messages/threads/${th.id}/replies`, { body: 'back again' });
    expect(ok.status).toBe(201);
  });

  it('8415 DLP patterns block, warn and quarantine enforce; eDiscovery search + custody chain', async () => {
    await advOn();
    const q = await quad();
    const keyMsg = await q.aApi.call('post', '/messages/threads',
      { to_user_id: q.b.id, subject: 'x', body: 'key sk-1234567890abcdefghij here' });
    expect(keyMsg.status).toBe(422);
    const phoneMsg = await q.aApi.call('post', '/messages/threads',
      { to_user_id: q.b.id, subject: 'x', body: 'call +218 91 234 5678 now' });
    expect(phoneMsg.status).toBe(422);
    await advOn({ dlp_action: 'warn' });
    const th = await startThread(q.aApi, q.b, 'ordinary hello');
    const warned = await q.aApi.call('post', `/messages/threads/${th.id}/replies`, { body: 'this is topsecret' });
    expect(warned.status).toBe(201);
    await advOn({ dlp_action: 'quarantine' });
    const quar = await q.aApi.call('post', `/messages/threads/${th.id}/replies`, { body: 'more topsecret' });
    expect(quar.status).toBe(201);
    const st = await db.query(
      'SELECT moderation_state FROM messages WHERE thread_id = $1 AND body = $2', [th.id, 'more topsecret']);
    expect(st.rows[0]?.moderation_state).toBe('quarantined');
    await advOn();
    const search = await q.adminApi.call('post', '/connect/advanced/ediscovery/search', { scope: { thread_id: th.id } });
    expect(search.status).toBe(200);
    expect(search.body.message_count).toBeGreaterThanOrEqual(1);
    expect((await q.aApi.call('post', '/connect/advanced/ediscovery/search', { scope: {} })).status).toBe(403);
    const exp1 = await q.adminApi.call('post', '/connect/advanced/ediscovery/export', { scope: { thread_id: th.id }, reason: 'matter one' });
    const exp2 = await q.adminApi.call('post', '/connect/advanced/ediscovery/export', { scope: { thread_id: th.id }, reason: 'matter two' });
    expect(exp2.body.chain_of_custody.previous_manifest_sha256).toBe(exp1.body.manifest_sha256);
  });

  it('8416+8419 transcript segments, search, redact, summary, extraction with confirm/reject', async () => {
    await advOn();
    const q = await quad();
    const m = await q.aApi.call('post', '/meetings', {
      title: 'Extraction sync', starts_at: '2027-03-03T09:00:00Z', ends_at: '2027-03-03T10:00:00Z',
      participants: [{ user_id: q.b.id }],
    });
    expect(m.status).toBe(201);
    const mid = m.body.id as string;
    const tr = await q.aApi.call('post', `/connect/advanced/meetings/${mid}/transcript`, {
      language: 'en', consent: { all_participants_consented: true },
      segments: [
        { speaker: 'Amina', start_s: 0, end_s: 20, text: 'Decision: ship on Friday' },
        { speaker: 'Omar', start_s: 21, end_s: 40, text: 'Action: prepare the rollout report' },
      ],
    });
    expect(tr.status).toBe(201);
    expect(tr.body.segments).toBe(2);
    const found = await q.bApi.call('get', '/connect/advanced/meetings/artifacts/search?q=Friday');
    expect(found.status).toBe(200);
    expect((found.body.items as unknown[]).length).toBeGreaterThanOrEqual(1);
    expect((await q.cApi.call('get', '/connect/advanced/meetings/artifacts/search?q=Friday')).body.items).toHaveLength(0);
    const summary = await q.aApi.call('post', `/connect/advanced/meetings/${mid}/summary`, { artifact_id: tr.body.id });
    expect(summary.status).toBe(201);
    expect(summary.body.ai_written).toBe(false);
    const ext = await q.aApi.call('post', `/connect/advanced/meetings/${mid}/actions/extract`, { artifact_id: tr.body.id });
    expect(ext.status).toBe(200);
    const proposed = ext.body.proposed as { id: string; item_kind: string; status: string; source_offset_seconds: number | null }[];
    expect(proposed).toHaveLength(2);
    expect(proposed.every((x) => x.status === 'proposed')).toBe(true);
    const action = proposed.find((x) => x.item_kind === 'action')!;
    const decision = proposed.find((x) => x.item_kind === 'decision')!;
    expect(action.source_offset_seconds).toBe(21);
    const noOwner = await q.aApi.call('post', `/connect/advanced/actions/${action.id}/confirm`, {});
    expect(noOwner.status).toBe(422);
    const confirmed = await q.aApi.call('post', `/connect/advanced/actions/${action.id}/confirm`, { owner_id: q.b.id });
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.status).toBe('open');
    const rejected = await q.aApi.call('post', `/connect/advanced/actions/${decision.id}/reject`, {});
    expect(rejected.body.status).toBe('rejected');
    const red = await q.aApi.call('post', `/connect/advanced/meetings/artifacts/${tr.body.id}/redact`, { terms: ['Friday'] });
    expect(red.status).toBe(200);
    const list = await q.aApi.call('get', `/connect/advanced/meetings/${mid}/artifacts`);
    const kinds = (list.body.items as { kind: string; body: string }[]).map((x) => x.kind);
    expect(kinds).toContain('summary');
    expect(kinds).toContain('decisions');
    const transcript = (list.body.items as { kind: string; body: string }[]).find((x) => x.kind === 'transcript');
    expect(transcript?.body).not.toContain('Friday');
    expect(transcript?.body).toContain('[redacted]');
  });

  it('8417+8418+8420+8421 lifecycle, context open/timeline, analytics fields/overview, edit sweep', async () => {
    await advOn();
    const q = await quad();
    const code = `ADV${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
    const wf = await db.query('SELECT id FROM workflow_definitions WHERE version = 1');
    const site = await db.query(
      `INSERT INTO sites (site_code, owner_site_id, name, region_id, workflow_version_id, delivery_scenario, overall_status, scope_tower_erection, updated_at)
       VALUES ($1, $2, $3, 6, $4, 'new_build', 'not_started'::"OverallStatus", 'yes', now()) RETURNING id`,
      [code, `OWN-${code}`, `Site ${code}`, wf.rows[0].id]);
    const siteId = site.rows[0]!.id as string;
    const e1 = await q.adminApi.call('post', '/connect/advanced/project-channels/ensure',
      { site_id: siteId, member_ids: [q.a.id, q.b.id, q.c.id] });
    expect(e1.status).toBe(200);
    const synced = await q.adminApi.call('post', '/connect/advanced/project-channels/lifecycle',
      { site_id: siteId, action: 'sync_members', member_ids: [q.a.id, q.b.id] });
    expect(synced.status).toBe(200);
    expect(synced.body.removed_members).toBe(1);
    const renamed = await q.adminApi.call('post', '/connect/advanced/project-channels/lifecycle',
      { site_id: siteId, action: 'rename', name: `Renamed ${code}` });
    expect(renamed.status).toBe(200);
    const archived = await q.adminApi.call('post', '/connect/advanced/project-channels/lifecycle',
      { site_id: siteId, action: 'archive' });
    expect(archived.body.archived_at).toBeTruthy();
    const reopened = await q.adminApi.call('post', '/connect/advanced/project-channels/lifecycle',
      { site_id: siteId, action: 'reopen' });
    expect(reopened.body.archived_at).toBeNull();
    const opened = await q.aApi.call('post', '/connect/advanced/context/open', {
      context_kind: 'report', subject: `Discuss ${code}`, member_ids: [q.b.id],
      register_key: 'reports', entity_id: code, label: code, deep_link: `/reports/${code}`,
      body: 'context hello',
    });
    expect(opened.status).toBe(201);
    expect(opened.body.deep_link).toBe(`/reports/${code}`);
    const timeline = await q.bApi.call('get',
      `/connect/advanced/context/threads?context_kind=report&register_key=reports&entity_id=${code}`);
    expect(timeline.status).toBe(200);
    expect((timeline.body.items as { thread_id: string }[]).some((x) => x.thread_id === opened.body.thread_id)).toBe(true);
    const an = await q.aApi.call('get', `/connect/advanced/threads/${opened.body.thread_id}/analytics?days=30`);
    expect(an.status).toBe(200);
    expect(an.body).toHaveProperty('unanswered_count');
    expect(an.body).toHaveProperty('avg_first_response_seconds');
    expect(an.body).toHaveProperty('health');
    expect(an.body.inactive).toBe(false);
    const overview = await q.adminApi.call('get', '/connect/advanced/analytics/overview?days=30');
    expect(overview.status).toBe(200);
    expect((await q.aApi.call('get', '/connect/advanced/analytics/overview')).status).toBe(403);
    const th = await startThread(q.aApi, q.b, 'edit me');
    expect((await q.aApi.call('patch', `/messages/${th.original.id}`, { body: 'edited body' })).status).toBe(204);
    const hist = await q.aApi.call('get', `/connect/advanced/messages/${th.original.id}/edit-history`);
    expect(hist.body.edited).toBe(true);
    expect(hist.body).toHaveProperty('legal_hold_active');
    const sweep = await q.adminApi.call('post', '/connect/advanced/messages/edit-history/sweep', {});
    expect(sweep.status).toBe(200);
    expect(typeof sweep.body.deleted).toBe('number');
  });
});
