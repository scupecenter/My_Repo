import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { type Actor, plainAdmin } from './wf-helpers';

/** Migration 8024 (AUTO-G8): the baseline writer. A draft is built from baseline_proposal, approving it supersedes the previous approved version, both steps are audited with a reason. */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let draftId: string;
let firstApproved: string | null = null;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const statuses = async () => (await db.query(`SELECT id::text, status FROM baseline_versions ORDER BY version`)).rows as { id: string; status: string }[];

describe('baseline writer', () => {
  it('needs a reason and writes a draft with the next version number, never approved', async () => {
    expect((await admin.api.call('post', '/baselines', {})).status).toBe(422);
    const before = (await db.query(`SELECT coalesce(max(version), 0)::int AS m FROM baseline_versions`)).rows[0].m;
    const r = await admin.api.call('post', '/baselines', { reason: 'Baseline test draft', label: 'Test baseline' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body).toMatchObject({ version: before + 1, status: 'draft', label: 'Test baseline' });
    draftId = r.body.id;
    const row = (await db.query(`SELECT status, approved_by FROM baseline_versions WHERE id = $1`, [draftId])).rows[0];
    expect(row).toEqual({ status: 'draft', approved_by: null });
    const audit = await db.query(`SELECT reason FROM audit_log WHERE action = 'baseline_create_draft' AND entity_id = $1`, [draftId]);
    expect(audit.rows).toEqual([{ reason: 'Baseline test draft' }]);
  });

  it('the entries of a draft come from the proposal: one date per site and milestone, no cancelled site', async () => {
    const bad = await db.query(
      `SELECT count(*)::int AS n FROM baseline_entries e JOIN sites s ON s.id = e.site_id WHERE e.version_id = $1 AND s.overall_status = 'cancelled'`, [draftId]);
    expect(bad.rows[0].n).toBe(0);
    const wrong = await db.query(
      `SELECT count(*)::int AS n FROM baseline_entries e WHERE e.version_id = $1 AND e.baseline_date IS DISTINCT FROM
         (SELECT p.proposed_date FROM baseline_proposal(e.site_id) p WHERE p.milestone_code = e.milestone_code)`, [draftId]);
    expect(wrong.rows[0].n).toBe(0);
  });

  it('approving needs a reason, makes this version the only approved one and supersedes the previous', async () => {
    expect((await admin.api.call('post', `/baselines/${draftId}/approve`, {})).status).toBe(422);
    // make the draft approvable even when the test database holds no site with an MS1 date
    await db.query(
      `INSERT INTO baseline_entries (version_id, site_id, region_id, milestone_code, baseline_date)
       SELECT $1, s.id, s.region_id, 'ZZ-TEST', current_date FROM sites s
        WHERE NOT EXISTS (SELECT 1 FROM baseline_entries e WHERE e.version_id = $1) LIMIT 1`, [draftId]);
    const have = (await db.query(`SELECT count(*)::int AS n FROM baseline_entries WHERE version_id = $1`, [draftId])).rows[0].n;
    if (have === 0) return; // no site at all: the empty-draft refusal is covered below
    firstApproved = (await db.query(`SELECT id::text FROM baseline_versions WHERE status = 'approved' LIMIT 1`)).rows[0]?.id ?? null;
    const r = await admin.api.call('post', `/baselines/${draftId}/approve`, { reason: 'Baseline test approval' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ id: draftId, status: 'approved' });
    const st = await statuses();
    expect(st.filter((x) => x.status === 'approved').map((x) => x.id)).toEqual([draftId]);
    if (firstApproved) expect(st.find((x) => x.id === firstApproved)?.status).toBe('superseded');
    const audit = await db.query(`SELECT reason FROM audit_log WHERE action = 'baseline_approve' AND entity_id = $1`, [draftId]);
    expect(audit.rows).toEqual([{ reason: 'Baseline test approval' }]);
    const who = (await db.query(`SELECT approved_by, approved_at FROM baseline_versions WHERE id = $1`, [draftId])).rows[0];
    expect(who.approved_by).not.toBeNull();
    expect(who.approved_at).not.toBeNull();
  });

  it('an approved version cannot be approved again, an unknown id is 404 and a draft without dates is refused', async () => {
    const a = (await db.query(`SELECT id::text FROM baseline_versions WHERE status = 'approved' LIMIT 1`)).rows[0]?.id;
    if (a) expect((await admin.api.call('post', `/baselines/${a}/approve`, { reason: 'Again' })).status).toBe(409);
    expect((await admin.api.call('post', `/baselines/00000000-0000-4000-8000-000000000000/approve`, { reason: 'Unknown' })).status).toBe(404);
    const empty = await db.query(`INSERT INTO baseline_versions (version, label, status) VALUES ((SELECT max(version) + 1 FROM baseline_versions), 'empty', 'draft') RETURNING id::text`);
    expect((await admin.api.call('post', `/baselines/${empty.rows[0].id}/approve`, { reason: 'Nothing to approve' })).status).toBe(422);
  });

  it('lists the versions with their counts, newest first', async () => {
    const r = await admin.api.call('get', '/baselines');
    expect(r.status).toBe(200);
    const v = r.body.versions as { version: number }[];
    expect(v.length).toBeGreaterThan(0);
    for (let i = 1; i < v.length; i++) expect(v[i - 1]!.version).toBeGreaterThan(v[i]!.version);
    expect(r.body.can_edit).toBe(true);
  });
});
