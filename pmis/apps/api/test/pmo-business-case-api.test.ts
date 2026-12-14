import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggedIn, makeAdmin, startApp, superDb, type Api } from './helpers';
import { actor } from './wf-helpers';

/**
 * Business case completion (migration 11624, P1 points 15 + 24): stored
 * guarded settings off by default, one unified case per investment with
 * server-judged economics/leakage/PIR, completeness in the database,
 * approver never the creator, PIR closure with lessons and verdict.
 */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  await db.query('SELECT pg_advisory_lock(1162401)');
}, 600000);
afterAll(async () => {
  await app.close();
  await db.query('SELECT pg_advisory_unlock(1162401)');
  await db.end();
});

const REASON = 'reviewed against the portfolio plan';
async function admin() {
  const u = await makeAdmin(db);
  const api = await loggedIn(app, u);
  expect((await api.stepUp(u.password)).status).toBe(200);
  return { u, api };
}
async function settingsOf(api: Api) {
  const cur = await api.call('get', '/settings/pmo-business-case');
  expect(cur.status).toBe(200);
  const data = { ...cur.body };
  const version = data.version as number;
  delete data.version;
  delete data.can_edit;
  delete data.labels;
  delete data.updated_at;
  delete data.updated_by;
  return { version, data };
}
const caseBody = {
  reason: REASON, title_en: 'Fibre rollout business case', portfolio_code: 'PF-01',
  options: [
    { key: 'do_nothing', is_do_nothing: true, cost: 0, benefit: 0 },
    { key: 'build', is_do_nothing: false, cost: 1000, benefit: 1800,
      cash_flows: [{ year_offset: 0, cost: 1000, benefit: 0 },
        { year_offset: 1, cost: 0, benefit: 600 },
        { year_offset: 2, cost: 0, benefit: 600 },
        { year_offset: 3, cost: 0, benefit: 600 }] },
  ],
  recommended_key: 'build', risks: ['adoption'], rationale: 'Net value positive with managed risk',
  benefit_lines: [{ key: 'benefits', planned: 2000, realised: 1500, cause: 'delay' }],
  go_live_date: '2026-09-01',
};

describe('pmo business case (11624)', () => {
  it('is off by default, refuses writes while off, and settings are never taken from a case request', async () => {
    const ad = await admin();
    const { version, data } = await settingsOf(ad.api);
    expect(data.enabled).toBe(false);
    expect((await ad.api.call('post', '/pmo-business-cases', caseBody)).status).toBeGreaterThanOrEqual(400);
    const plain = await actor(app, db, { grants: [['sites', 'view']] });
    expect((await plain.api.call('get', '/pmo-business-cases')).status).toBe(403);
    const on = await ad.api.call('put', '/settings/pmo-business-case',
      { ...data, enabled: true, reason: REASON }, { 'If-Match': `"${version}"` });
    expect(on.status).toBe(200);
    expect(on.body.enabled).toBe(true);
    expect((await ad.api.call('put', '/settings/pmo-business-case',
      { ...data, enabled: true, reason: REASON }, { 'If-Match': `"${version}"` })).status).toBe(412);
    // a case request carrying settings fields is refused by the strict schema
    expect((await ad.api.call('post', '/pmo-business-cases',
      { ...caseBody, discount_rate_pct: 0 })).status).toBe(422);
  });

  it('runs create, economics, leakage, submit, approve by another admin, and PIR closure', async () => {
    const ad = await admin();
    const made = await ad.api.call('post', '/pmo-business-cases', caseBody);
    expect(made.status).toBe(201);
    expect(made.body.status).toBe('draft');
    expect(made.body.errors).toEqual([]);
    const build = made.body.economics.options.find((o: { key: string }) => o.key === 'build');
    expect(build.roi_pct).toBe(80);
    expect(build.npv).toBeGreaterThan(500);
    expect(build.irr_pct).toBeGreaterThan(30);
    expect(build.cost_of_delay).toBeGreaterThan(0);
    expect(made.body.economics.best_key).toBe('build');
    expect(made.body.leakage).toMatchObject({ leakage: 500, leakage_pct: 25, warning: true });
    expect(made.body.pir.status).toBe('overdue');
    const id = made.body.id as string;
    const submitted = await ad.api.call('post', `/pmo-business-cases/${id}/decide`,
      { action: 'submit', reason: REASON }, { 'If-Match': '"1"' });
    expect(submitted.status).toBe(200);
    // the creator never approves their own case
    expect((await ad.api.call('post', `/pmo-business-cases/${id}/decide`,
      { action: 'approve', reason: REASON }, { 'If-Match': '"2"' })).status).toBeGreaterThanOrEqual(400);
    const other = await admin();
    const approved = await other.api.call('post', `/pmo-business-cases/${id}/decide`,
      { action: 'approve', reason: REASON }, { 'If-Match': '"2"' });
    expect(approved.status).toBe(200);
    expect(approved.body.status).toBe('approved');
    // PIR closure needs lessons and a verdict
    expect((await other.api.call('post', `/pmo-business-cases/${id}/decide`,
      { action: 'pir_close', reason: REASON }, { 'If-Match': '"3"' })).status).toBeGreaterThanOrEqual(400);
    const closed = await other.api.call('post', `/pmo-business-cases/${id}/decide`,
      { action: 'pir_close', reason: REASON, pir_lessons: 'Adoption lagged the plan',
        pir_verdict: 'partially_realised' }, { 'If-Match': '"3"' });
    expect(closed.status).toBe(200);
    expect(closed.body.pir.status).toBe('closed');
    const list = await other.api.call('get', '/pmo-business-cases?status=approved');
    expect(list.body.items.some((i: { id: string }) => i.id === id)).toBe(true);
    const register = await other.api.call('get', '/pmo-business-cases/leakage-register');
    expect(register.status).toBe(200);
    expect(Array.isArray(register.body.portfolios)).toBe(true);
  });

  it('refuses submitting an incomplete case', async () => {
    const ad = await admin();
    const made = await ad.api.call('post', '/pmo-business-cases',
      { ...caseBody, options: [caseBody.options[1]], risks: [], rationale: 'short' });
    expect(made.status).toBe(201);
    expect(made.body.errors).toContain('do_nothing_option_required');
    expect((await ad.api.call('post', `/pmo-business-cases/${made.body.id}/decide`,
      { action: 'submit', reason: REASON }, { 'If-Match': '"1"' })).status).toBeGreaterThanOrEqual(400);
  });
});
