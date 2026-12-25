import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggedIn, makeAdmin, startApp, superDb } from './helpers';
import { actor } from './wf-helpers';

/** K-6 (m209/m205/m210): the committee policy link report (migration 10602), the multi-project layer and the mobile flag. */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await app.close();
  await db.end();
});

/** An existing register definition and one of its current records (made if none exists). */
async function testRegister(): Promise<{ key: string; module: string; recordId: string }> {
  const def = await db.query('SELECT register_key, module_key FROM register_definitions ORDER BY register_key LIMIT 1');
  expect(def.rows.length).toBeGreaterThan(0);
  const key = def.rows[0].register_key as string;
  const module = def.rows[0].module_key as string;
  const rec = await db.query('SELECT id FROM register_records WHERE register_key = $1 AND is_current ORDER BY id LIMIT 1', [key]);
  if (rec.rows.length) return { key, module, recordId: rec.rows[0].id as string };
  const id = randomUUID();
  await db.query("INSERT INTO register_records (id, entity_id, register_key, state, is_current, is_global) VALUES ($1, $2, $3, 'entry', true, true)", [id, randomUUID(), key]);
  return { key, module, recordId: id };
}

describe('committee policy link report', () => {
  it('lists the 11 seeded policies with their carriers and owners; a reader without the reports view is refused', async () => {
    const viewer = await actor(app, db, { grants: [['reports', 'view']] });
    const r = await viewer.api.call('get', '/reports/committee-policy');
    expect(r.status).toBe(200);
    expect(r.body.summary.total).toBe(11);
    expect(r.body.summary.on_main).toBe(10);
    expect(r.body.summary.open_pr).toBe(1);
    expect(r.body.summary.current).toBe(11);
    expect(r.body.show_on_mobile).toBe(true);
    // Referral only to the steering committee decision file (#4050): no
    // second committee/quorum/vote in this report.
    expect(r.body.show_steering_link).toBe(true);
    expect(r.body.steering_committee).toEqual({ route: '/steering-committee', decision_place: 'steering_committee_screen', referral_only: true, decision_ref_source: 'steering_decisions.decision_ref' });
    // Downstream reader of the one decision reference (decision 429, #4050
    // migration 12340): every listed decision carries the exact
    // steering_decisions.decision_ref, never a second minted number.
    expect(typeof r.body.steering_decision_count).toBe('number');
    expect(Array.isArray(r.body.steering_decisions)).toBe(true);
    expect(r.body.steering_decisions.length).toBeLessThanOrEqual(20);
    // Visibility is the owner's door (steering_can_see): this fresh
    // reports-only reader is no committee member, presenter, sponsor or
    // action owner, so no steering reference or count leaks to them.
    expect(r.body.steering_decisions).toEqual([]);
    expect(r.body.steering_decision_count).toBe(0);
    for (const dec of r.body.steering_decisions) {
      expect(dec.decision_ref).toMatch(/^SC-[0-9a-f-]{36}$/);
      expect(dec.route).toContain('/steering-committee?submission=');
      // Same reference, same evidence version, project identity (code is
      // display only), recorded quorum and closure-evidence counts.
      expect(dec.evidence_pack_sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(dec).toHaveProperty('project_id');
      expect(typeof dec.quorum_votes_recorded).toBe('number');
      expect(dec.actions_closed).toBeLessThanOrEqual(dec.actions_total);
      expect(dec.closure_evidence_count).toBeLessThanOrEqual(dec.actions_closed);
    }
    expect(r.body).not.toHaveProperty('quorum');
    expect(r.body).not.toHaveProperty('votes');
    expect(r.body.items.every((p: { steering_committee_route: string }) => p.steering_committee_route === '/steering-committee')).toBe(true);
    const byKey = new Map<string, { owner_path: string; carrier_status: string }>(r.body.items.map((p: { key: string }) => [p.key, p]));
    expect(byKey.get('membership')?.owner_path).toBe('admin/matrix');
    expect(byKey.get('decision_levels')?.owner_path).toBe('steering-committee');
    expect(byKey.get('amount_authority')?.carrier_status).toBe('open_pr');
    expect(byKey.get('audit')?.owner_path).toBe('audit');

    const plain = await actor(app, db, { grants: [['sites', 'view']] });
    const denied = await plain.api.call('get', '/reports/committee-policy');
    expect(denied.status).toBe(403);
  });

  it('moves a policy through the review workflow (reason, step-up, audited); a change notifies the other System Admin', async () => {
    const adminA = await makeAdmin(db);
    const adminB = await makeAdmin(db);
    const api = await loggedIn(app, adminA);
    const noStep = await api.call('patch', '/reports/committee-policy/amount_authority', { review_status: 'needs_review', note: 'limits still open', version: 0, reason: 'limits still open' });
    expect(noStep.status).toBe(401);
    expect(noStep.body.code).toBe('step_up_required');
    expect((await api.stepUp(adminA.password)).status).toBe(200);

    const rep = await api.call('get', '/reports/committee-policy');
    expect(rep.status).toBe(200);
    const moved = await api.call('patch', '/reports/committee-policy/amount_authority', { review_status: 'needs_review', note: 'limits still open', version: rep.body.version, reason: 'limits still open' });
    expect(moved.status).toBe(200);
    expect(moved.body.items.find((p: { key: string }) => p.key === 'amount_authority').review_status).toBe('needs_review');
    const audit = await db.query("SELECT count(*)::int AS n FROM audit_log WHERE action = 'committee_policy_link_update' AND entity_id = 'amount_authority'");
    expect(audit.rows[0].n).toBeGreaterThanOrEqual(1);
    const notes = await db.query("SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND link = '/reports/committee-policy' AND title LIKE 'Committee policy changed%'", [adminB.id]);
    expect(notes.rows[0].n).toBeGreaterThanOrEqual(1);

    const stale = await api.call('patch', '/reports/committee-policy/amount_authority', { review_status: 'current', note: 'done', version: 99, reason: 'stale version here' });
    expect(stale.status).toBe(412);

    // restore, so the suite is re-runnable
    const back = await api.call('patch', '/reports/committee-policy/amount_authority', { review_status: 'current', note: 'limits carried', version: rep.body.version, reason: 'restoring the review state' });
    expect(back.status).toBe(200);
  });

  it('serves both settings; a bad cadence and a stale version are refused', async () => {
    const admin = await makeAdmin(db);
    const api = await loggedIn(app, admin);
    expect((await api.stepUp(admin.password)).status).toBe(200);
    const s = await api.call('get', '/settings/committee-policy-links');
    expect(s.status).toBe(200);
    expect(s.body.review_cadence_days).toBe(30);
    expect(s.body.show_on_mobile).toBe(true);
    expect(s.body.show_steering_link).toBe(true);
    const bad = await api.call('put', '/settings/committee-policy-links', { enabled: true, review_cadence_days: 0, notify_on_change: true, show_on_mobile: true, reason: 'bad cadence' }, { 'If-Match': String(s.headers['etag']) });
    expect(bad.status).toBe(422);
    const stale = await api.call('put', '/settings/committee-policy-links', { enabled: true, review_cadence_days: 90, notify_on_change: true, show_on_mobile: true, reason: 'stale version' }, { 'If-Match': '99' });
    expect(stale.status).toBe(412);
    const ok = await api.call('put', '/settings/committee-policy-links', { enabled: true, review_cadence_days: 90, notify_on_change: true, show_on_mobile: true, show_steering_link: false, reason: 'quarterly review' }, { 'If-Match': String(s.headers['etag']) });
    expect(ok.status).toBe(200);
    expect(ok.body.review_cadence_days).toBe(90);
    expect(ok.body.show_steering_link).toBe(false);
    const hidden = await api.call('get', '/reports/committee-policy');
    expect(hidden.body.steering_committee.route).toBeNull();
    expect(hidden.body.steering_decisions).toEqual([]);
    expect(hidden.body.steering_decision_count).toBe(0);
    expect(ok.body.version).toBe(s.body.version + 1);
    const back = await api.call('put', '/settings/committee-policy-links', { enabled: true, review_cadence_days: 30, notify_on_change: true, show_on_mobile: true, show_steering_link: true, reason: 'restoring the cadence' }, { 'If-Match': String(ok.headers['etag']) });
    expect(back.status).toBe(200);

    const p = await api.call('get', '/settings/project-register-links');
    expect(p.status).toBe(200);
    expect(p.body.show_on_mobile).toBe(true);
    const pok = await api.call('put', '/settings/project-register-links', { enabled: true, show_on_mobile: false, notify_on_link: true, reason: 'hide on mobile' }, { 'If-Match': String(p.headers['etag']) });
    expect(pok.status).toBe(200);
    expect(pok.body.show_on_mobile).toBe(false);
    const pback = await api.call('put', '/settings/project-register-links', { enabled: true, show_on_mobile: true, notify_on_link: true, reason: 'restoring mobile' }, { 'If-Match': String(pok.headers['etag']) });
    expect(pback.status).toBe(200);
  });
});

describe('multi-project layer', () => {
  it('links a current record to a project by identity, shows it on both sides, refuses a foreign project, and unlinks it', async () => {
    const reg = await testRegister();
    const projectId = randomUUID();
    const code = `K6-${Date.now().toString(36).toUpperCase()}`;
    await db.query("INSERT INTO projects (id, code, name_en, status) VALUES ($1, $2, 'K6 link project', 'draft')", [projectId, code]);
    const otherProjectId = randomUUID();
    await db.query("INSERT INTO projects (id, code, name_en, status) VALUES ($1, $2, 'K6 other project', 'draft')", [otherProjectId, `${code}-B`]);

    const admin = await makeAdmin(db);
    const api = await loggedIn(app, admin);
    expect((await api.stepUp(admin.password)).status).toBe(200);
    const empty = await api.call('get', `/projects/${projectId}/register-links`);
    expect(empty.status).toBe(200);
    expect(empty.body.total).toBe(0);
    expect(empty.body.project_id).toBe(projectId);
    expect(empty.body.project_display_code).toBe(code);

    const added = await api.call('post', `/projects/${projectId}/register-links`, { register_key: reg.key, record_id: reg.recordId, note: 'main record', reason: 'linking the record' });
    expect(added.status).toBe(201);
    expect(added.body.total).toBe(1);
    expect(added.body.links[0].register_key).toBe(reg.key);
    expect(added.body.links[0].project_id).toBe(projectId);
    expect(added.body.links[0].project_display_code).toBe(code);
    const linkId = added.body.links[0].id as string;
    const audit = await db.query("SELECT count(*)::int AS n FROM audit_log WHERE action = 'project_register_link_add'");
    expect(audit.rows[0].n).toBeGreaterThanOrEqual(1);

    const dup = await api.call('post', `/projects/${projectId}/register-links`, { register_key: reg.key, record_id: reg.recordId, reason: 'duplicate link here' });
    expect(dup.status).toBe(422);
    const missing = await api.call('post', `/projects/${projectId}/register-links`, { register_key: reg.key, record_id: randomUUID(), reason: 'no such record here' });
    expect(missing.status).toBe(404);
    const noProject = await api.call('post', `/projects/${randomUUID()}/register-links`, { register_key: reg.key, record_id: reg.recordId, reason: 'no such project here' });
    expect(noProject.status).toBe(404);

    const rev = await api.call('get', `/registers/${reg.key}/records/${reg.recordId}/projects`);
    expect(rev.status).toBe(200);
    expect(rev.body.projects).toContainEqual({ project_id: projectId, project_display_code: code });

    // The link belongs to its project: removing it through another project is refused.
    const foreign = await api.call('delete', `/projects/${otherProjectId}/register-links/${linkId}`, { reason: 'wrong project removal' });
    expect(foreign.status).toBe(404);

    const removed = await api.call('delete', `/projects/${projectId}/register-links/${linkId}`, { reason: 'record no longer in this project' });
    expect(removed.status).toBe(200);
    expect(removed.body.total).toBe(0);
    const gone = await api.call('get', `/registers/${reg.key}/records/${reg.recordId}/projects`);
    expect(gone.body.projects).not.toContainEqual({ project_id: projectId, project_display_code: code });
  });
});
