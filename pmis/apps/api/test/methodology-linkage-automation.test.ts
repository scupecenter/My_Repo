import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { Actor, plainAdmin } from './wf-helpers';
import { JobsService } from '../src/jobs/jobs.service';

/**
 * Methodology linkage/automation (202612302015): for each of waterfall,
 * scrum, kanban and hybrid a Connect meeting is linked as a ceremony, an
 * output is proposed, human-confirmed and converted into its live target
 * (decision / risk register / CCB change request / owner+due task);
 * PAC handover batch + custody acceptance flips the release to
 * handed_over; the scan and the live report (zero double-count, CSV)
 * answer; FORCE RLS holds on every new table.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let adminId: string;
let receiverId: string;
const reason = 'Methodology linkage acceptance test';
const projects = {} as Record<'waterfall' | 'scrum' | 'kanban' | 'hybrid', string>;
const due = new Date(Date.now() + 2 * 86400_000).toISOString();

async function meeting(title: string): Promise<string> {
  const r = await db.query(
    `INSERT INTO connect_meetings (title, starts_at, ends_at, created_by)
     VALUES ($1, now() + interval '1 hour', now() + interval '2 hours', $2)
     RETURNING id`, [title, adminId]);
  return r.rows[0].id as string;
}

async function ceremony(projectId: string, kind: string, extra: Record<string, unknown> = {}) {
  const meetingId = await meeting(`${kind} ceremony`);
  const r = await admin.api.call('post', `/projects/${projectId}/methodology/ceremonies`,
    { meeting_id: meetingId, ceremony_kind: kind, reason, ...extra });
  expect(r.status).toBe(201);
  return r.body;
}

async function propose(projectId: string, linkId: string, body: Record<string, unknown>) {
  const r = await admin.api.call('post',
    `/projects/${projectId}/methodology/ceremonies/${linkId}/outputs`,
    { owner_id: adminId, due_at: due, reason, ...body });
  expect(r.status).toBe(201);
  expect(r.body.status).toBe('proposed');
  return r.body;
}

async function confirmAndConvert(projectId: string, output: { id: string; version: number }) {
  const early = await admin.api.call('post',
    `/projects/${projectId}/methodology/outputs/${output.id}/convert`,
    { reason }, { 'If-Match': `"${output.version}"` });
  expect(early.status).toBe(422); // never converts before human confirmation
  const confirmed = await admin.api.call('post',
    `/projects/${projectId}/methodology/outputs/${output.id}/confirm`,
    { human_confirmed: true, reason }, { 'If-Match': `"${output.version}"` });
  expect(confirmed.status).toBe(200);
  expect(confirmed.body.status).toBe('confirmed');
  const converted = await admin.api.call('post',
    `/projects/${projectId}/methodology/outputs/${output.id}/convert`,
    { reason }, { 'If-Match': `"${confirmed.body.version}"` });
  expect(converted.status).toBe(200);
  expect(converted.body.status).toBe('converted');
  expect(converted.body.converted_id).toBeTruthy();
  return converted.body;
}

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  adminId = (await db.query(
    "SELECT id FROM users WHERE status = 'active' AND deleted_at IS NULL ORDER BY created_at LIMIT 1")).rows[0].id;
  const suffix = Math.random().toString(36).slice(2, 8).toUpperCase();
  receiverId = (await db.query(
    `INSERT INTO users (email, display_name, status, updated_at)
     VALUES ($1, 'Custody receiver', 'active', now()) RETURNING id`,
    [`custody.${suffix.toLowerCase()}@example.test`])).rows[0].id;
  for (const m of ['waterfall', 'scrum', 'kanban', 'hybrid'] as const) {
    const id = (await db.query(
      `INSERT INTO projects (code, name_en, delivery_methodology)
       VALUES ($1, $2, $3) RETURNING id`,
      [`LINK${m.slice(0, 2).toUpperCase()}${suffix}`, `Linkage ${m}`, m])).rows[0].id;
    projects[m] = id;
  }
  const portfolioId = (await db.query(
    "INSERT INTO pmo_portfolios (code, name_en) VALUES ($1, 'Linkage portfolio') RETURNING id",
    [`LINKPF${suffix}`])).rows[0].id;
  await db.query(
    `INSERT INTO pmo_portfolio_projects (portfolio_id, project_id) VALUES ($1, $2)
     ON CONFLICT (project_id) DO UPDATE SET portfolio_id = EXCLUDED.portfolio_id`,
    [portfolioId, projects.hybrid]);
  await db.query(
    "INSERT INTO pmo_change_control_boards (portfolio_id, code, name_en) VALUES ($1, $2, 'Linkage CCB')",
    [portfolioId, `LINKCCB${suffix}`]);
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('methodology linkage automation (202612302015)', () => {
  it('waterfall gate ceremony: decision lands in meeting decisions + unified view', async () => {
    const link = await ceremony(projects.waterfall, 'gate_review', { gate_code: 'G4' });
    expect(link.methodology).toBe('waterfall');
    const output = await propose(projects.waterfall, link.id, {
      output_kind: 'decision', title: 'Gate G4 approved with conditions',
      body: 'Proceed to site acceptance once snags close.' });
    const converted = await confirmAndConvert(projects.waterfall, output);
    expect(converted.converted_kind).toBe('connect_meeting_decision');
    expect(converted.converted_ref).toBeTruthy(); // pmo_decision_register row
    const unified = await db.query(
      `SELECT count(*)::int AS n FROM v_governance_decisions_unified
        WHERE id = $1 AND origin_kind = 'meeting'`, [converted.converted_id]);
    expect(unified.rows[0].n).toBe(1);
  });

  it('scrum review ceremony: risk lands in the risks register entry path', async () => {
    const link = await ceremony(projects.scrum, 'sprint_review');
    expect(link.methodology).toBe('scrum');
    const output = await propose(projects.scrum, link.id, {
      output_kind: 'risk', title: 'Vendor delivery may slip the sprint',
      body: 'Single-source antenna vendor.', payload: { probability: 4, impact: 5 } });
    const converted = await confirmAndConvert(projects.scrum, output);
    expect(converted.converted_kind).toBe('risk_register');
    const risk = await db.query(
      `SELECT state, data ->> 'risk_owner_user' AS owner FROM register_records
        WHERE register_key = 'risks' AND entity_id = $1`, [converted.converted_id]);
    expect(risk.rows[0].state).toBe('entry');
    expect(risk.rows[0].owner).toBe(adminId);
  });

  it('kanban review ceremony: action becomes an owner + due task on the board', async () => {
    const link = await ceremony(projects.kanban, 'kanban_review');
    expect(link.methodology).toBe('kanban');
    const output = await propose(projects.kanban, link.id, {
      output_kind: 'action', title: 'Clear the review column bottleneck',
      body: 'Pair reviewers for two days.' });
    const converted = await confirmAndConvert(projects.kanban, output);
    expect(converted.converted_kind).toBe('agile_work_item');
    const item = await db.query(
      'SELECT assignee_id, due_at, kind FROM agile_work_items WHERE id = $1',
      [converted.converted_id]);
    expect(item.rows[0].assignee_id).toBe(adminId);
    expect(item.rows[0].due_at).toBeTruthy();
    expect(item.rows[0].kind).toBe('task');
  });

  it('hybrid CCB ceremony: change request lands on the portfolio CCB board', async () => {
    const link = await ceremony(projects.hybrid, 'ccb', { gate_code: 'G6' });
    expect(link.methodology).toBe('hybrid');
    const output = await propose(projects.hybrid, link.id, {
      output_kind: 'change_request', title: 'Add a second carrier scope',
      body: 'Scope growth beyond the Fix tolerance.',
      payload: { change_kind: 'scope' } });
    const converted = await confirmAndConvert(projects.hybrid, output);
    expect(converted.converted_kind).toBe('pmo_change_request');
    expect(converted.converted_ref).toMatch(/^CR-CER-/);
    expect(converted.authority).toBeTruthy(); // resolve_change_authority evaluated
    const cr = await db.query(
      'SELECT status, project_id FROM pmo_change_requests WHERE id = $1',
      [converted.converted_id]);
    expect(cr.rows[0].status).toBe('draft');
    expect(cr.rows[0].project_id).toBe(projects.hybrid);
  });

  it('PAC handover batch: custody acceptance gates the O&M handover', async () => {
    const release = await admin.api.call('post',
      `/projects/${projects.scrum}/agile/releases`,
      { name: 'Linkage release', status: 'ready', reason });
    expect(release.status).toBe(201);
    const batch = await admin.api.call('post',
      `/projects/${projects.scrum}/methodology/handover-batches`, {
        batch_code: 'PAC-LINK-1', acceptance_stage: 'pac',
        release_id: release.body.id, owner_id: adminId, due_at: due,
        om_workflow_ref: 'OM-LINK-1', reason });
    expect(batch.status).toBe(201);
    const custody = await admin.api.call('post',
      `/projects/${projects.scrum}/methodology/handover-batches/${batch.body.id}/custody`,
      { from_user_id: adminId, to_user_id: receiverId,
        asset_ref: 'SITE-ASSET-001', reason });
    expect(custody.status).toBe(201);
    const blocked = await admin.api.call('put',
      `/projects/${projects.scrum}/methodology/handover-batches/${batch.body.id}`,
      { status: 'handed_over', reason }, { 'If-Match': `"${batch.body.version}"` });
    expect(blocked.status).toBe(422); // custody not accepted yet
    const accepted = await admin.api.call('post',
      `/projects/${projects.scrum}/methodology/custody/${custody.body.id}/accept`,
      { human_confirmed: true, reason }, { 'If-Match': `"${custody.body.version}"` });
    expect(accepted.status).toBe(200);
    const handed = await admin.api.call('put',
      `/projects/${projects.scrum}/methodology/handover-batches/${batch.body.id}`,
      { status: 'handed_over', reason }, { 'If-Match': `"${batch.body.version}"` });
    expect(handed.status).toBe(200);
    expect(handed.body.handed_over_at).toBeTruthy();
    const rel = await db.query(
      'SELECT status, om_workflow_ref FROM agile_releases WHERE id = $1',
      [release.body.id]);
    expect(rel.rows[0].status).toBe('handed_over');
    expect(rel.rows[0].om_workflow_ref).toBe('OM-LINK-1');
  });

  it('linkage read, settings, scan, live report with zero double-count and CSV', async () => {
    const linkage = await admin.api.call('get',
      `/projects/${projects.hybrid}/methodology/linkage`);
    expect(linkage.status).toBe(200);
    expect(linkage.body.ai.can_execute).toBe(false);
    expect(linkage.body.ai.air_gapped_safe).toBe(true);
    expect(linkage.body.ceremonies.length).toBeGreaterThan(0);
    expect(linkage.body.governance.portfolio_id).toBeTruthy();

    const settings = await admin.api.call('get', '/settings/methodology-linkage');
    expect(settings.status).toBe(200);
    const { version, ...body } = settings.body;
    const saved = await admin.api.call('put', '/settings/methodology-linkage',
      { ...body, aging_hours: 48, reason }, { 'If-Match': `"${version}"` });
    expect(saved.status).toBe(200);
    expect(saved.body.aging_hours).toBe(48);
    const restored = await admin.api.call('put', '/settings/methodology-linkage',
      { ...body, reason }, { 'If-Match': `"${saved.body.version}"` });
    expect(restored.status).toBe(200);

    const scan = await admin.api.call('post', '/methodology/linkage-scan', { reason });
    expect(scan.status).toBe(200);
    for (const k of ['wip', 'aging', 'sprint', 'gate', 'handover']) {
      expect(typeof scan.body[k]).toBe('number');
    }

    const report = await admin.api.call('get',
      `/methodology/linkage-report?project_id=${projects.hybrid}`);
    expect(report.status).toBe(200);
    expect(report.body.by_methodology).toHaveLength(4);
    expect(report.body.double_counted).toBe(0);
    expect(report.body.ai.can_execute).toBe(false);
    const hybrid = report.body.by_methodology.find(
      (r: { delivery_methodology: string }) => r.delivery_methodology === 'hybrid');
    expect(hybrid.outputs_converted).toBeGreaterThan(0);

    const csv = await admin.api.call('get',
      `/methodology/linkage-report?project_id=${projects.hybrid}&format=csv`);
    expect(csv.status).toBe(200);
    expect(csv.text).toContain('delivery_methodology');
  });

  it('hourly notification_policy job scan survives an old in-flight agile item (202701011210)', async () => {
    // Regression: methodology_linkage_scan reads hybrid/SLA thresholds
    // through methodology_effective_config, whose person door raised
    // 'not allowed' for the actor-less signed job, rolling back the
    // whole notification_policy transaction on main (2027-01-01).
    await db.query(
      `INSERT INTO agile_work_items
         (project_id, title, status, board_column, assignee_id, started_at)
       VALUES ($1, 'Old in-flight linkage item', 'in_progress', 'in_progress',
               $2, now() - interval '30 days')`,
      [projects.hybrid, adminId]);
    const before = await db.query('SELECT clock_timestamp() AS at');
    await app.get(JobsService).runPolicyTick();
    const failed = await db.query(
      `SELECT name, error FROM job_runs
        WHERE started_at >= $1 AND outcome = 'failed' ORDER BY started_at`,
      [before.rows[0].at]);
    expect(failed.rows).toEqual([]);
  }, 120_000);

  it('FORCE RLS on every linkage table', async () => {
    const rls = await db.query(
      `SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class
        WHERE relname IN ('methodology_ceremony_links','methodology_ceremony_outputs',
          'handover_batches','custody_transfers') ORDER BY relname`);
    expect(rls.rows).toHaveLength(4);
    for (const row of rls.rows) {
      expect(row.relrowsecurity).toBe(true);
      expect(row.relforcerowsecurity).toBe(true);
    }
  });
});
