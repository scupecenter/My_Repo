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
      { ...caseBody, title_en: 'Incomplete fibre case', portfolio_code: 'PF-02', options: [caseBody.options[1]], risks: [], rationale: 'short' });
    expect(made.status).toBe(201);
    expect(made.body.errors).toContain('do_nothing_option_required');
    expect((await ad.api.call('post', `/pmo-business-cases/${made.body.id}/decide`,
      { action: 'submit', reason: REASON }, { 'If-Match': '"1"' })).status).toBeGreaterThanOrEqual(400);
  });
  it('PMI-08 register: settings, auditable aggregate, supplier relation and undeclared-conflict gate', async () => {
    const ad = await admin();
    const other = await admin();
    const { version, data } = await settingsOf(ad.api);
    const on = await ad.api.call('put', '/settings/pmo-business-case',
      { ...data, enabled: true, require_code_of_conduct: true, require_declarations: true,
        require_supplier_criteria: true, require_esg_classification: true,
        declaration_cadence_months: 12, code_of_conduct_version: 'v3',
        ethics_notify_channels: ['in_app', 'email'], reason: REASON },
      { 'If-Match': `"${version}"` });
    expect(on.status).toBe(200);
    expect(on.body).toMatchObject({ require_declarations: true, declaration_cadence_months: 12,
      code_of_conduct_version: 'v3' });
    const ethics = {
      status: 'in_review', reviewer_id: other.u.id, conflicts_declared: false,
      decision: 'register open', escalation_owner_id: other.u.id,
      code_of_conduct: { version: 'v3', owner_id: other.u.id, document_ref: 'doc:code-v3', effective_date: '2026-01-01' },
      declarations: [{ person_id: ad.u.id, role: 'buyer', code_version: 'v3',
        declared_at: '2026-12-14', due_date: '2026-12-14', conflict_status: 'none',
        evidence_ref: 'sign:buyer-v3' }],
      conflicts: [{ id: 'c1', person_id: ad.u.id, related_party_type: 'supplier',
        related_party_id: null, description: 'family link to a supplier', declared: false,
        severity: 'high', owner_id: other.u.id, status: 'open' }],
      supplier_criteria: [{ key: 'carbon', label: 'Carbon', category: 'environmental',
        weight: 100, method: 'ISO 14064 inventory', required: true }],
      supplier_assessments: [],
    };
    const made = await ad.api.call('post', '/pmo-business-cases', { ...caseBody,
      title_en: 'PMI-08 ethics register case', portfolio_code: 'PF-08',
      sustainability_metrics: [{ key: 'co2e', value: 12, unit: 'tCO2e',
        source: 'fuel invoices', decision: 'gate', category: 'environmental',
        lifecycle_stage: 'operate', impact_direction: 'negative',
        measurement_method: 'ISO 14064', factor_ref: 'factor:diesel-2026',
        period: '2026-Q4', review_date: '2027-03-31' }],
      ethics_review: ethics });
    expect(made.status).toBe(201);
    expect(made.body.sustainability.ethics_register).toMatchObject({
      code_version: 'v3', declarations_total: 1, declarations_complete: 1,
      conflicts_undeclared: 1, escalation_required: true, auditable: true });
    expect(made.body.sustainability.approvable).toBe(false);
    expect(made.body.errors).toContain('conflict_undeclared_escalation_required');
    expect(made.body.errors).toContain('supplier_assessments_required');
    expect(made.body.sustainability.impact[0]).toMatchObject({ key: 'co2e',
      unit: 'tCO2e', period: '2026-Q4', factor_ref: 'factor:diesel-2026' });
    expect((await ad.api.call('post', `/pmo-business-cases/${made.body.id}/decide`,
      { action: 'submit', reason: REASON }, { 'If-Match': '"1"' })).status).toBeGreaterThanOrEqual(400);
    // An assessment of a supplier that does not exist is refused by the guard.
    const badSupplier = await ad.api.call('post', '/pmo-business-cases', { ...caseBody,
      title_en: 'PMI-08 bad supplier case', portfolio_code: 'PF-09',
      ethics_review: { ...ethics, conflicts: [],
        supplier_assessments: [{ supplier_id: '10000000-0000-4000-8000-000000000099',
          criterion_key: 'carbon', verdict: 'pass', assessed_by: other.u.id,
          assessed_at: '2026-12-14', evidence_ref: 'audit:x' }] } });
    expect(badSupplier.status).toBeGreaterThanOrEqual(400);
    // Audit: the create write is in the audit log with actor and reason.
    const audit = await db.query(
      `SELECT count(*)::int AS n FROM public.audit_log
        WHERE entity_type = 'pmo_business_case' AND entity_id = $1`, [made.body.id]);
    expect(audit.rows[0].n).toBeGreaterThanOrEqual(1);
    const notice = await db.query(
      `SELECT count(*)::int AS n FROM public.notifications
        WHERE user_id = $1 AND kind = 'pmo_ethics_escalation'`, [other.u.id]);
    expect(notice.rows[0].n).toBeGreaterThanOrEqual(1);
    const mail = await db.query(
      `SELECT count(*)::int AS n FROM public.notifications
        WHERE user_id = $1 AND kind = 'pmo_ethics_escalation' AND channel = 'email'`,
      [other.u.id]);
    expect(mail.rows[0].n).toBeGreaterThanOrEqual(1);
  });

  it('PMI-08 completion: lead Sponsor approves, AI draft apply/undo really write the register', async () => {
    const ad = await admin();
    const sponsor = await admin();
    const third = await admin();
    const { version, data } = await settingsOf(ad.api);
    const off = await ad.api.call('put', '/settings/pmo-business-case',
      { ...data, enabled: true, require_code_of_conduct: false,
        require_declarations: false, require_supplier_criteria: false,
        require_esg_classification: false, code_of_conduct_version: '',
        reason: REASON }, { 'If-Match': `"${version}"` });
    expect(off.status).toBe(200);
    const made = await ad.api.call('post', '/pmo-business-cases', { ...caseBody,
      title_en: 'PMI-08 sponsor approval case', portfolio_code: 'PF-10',
      initiation: { problem_statement: 'Capacity gap in the north region',
        sponsors: [{ user_id: sponsor.u.id, lead: true, deputy_id: null }] } });
    expect(made.status).toBe(201);
    const id = made.body.id as string;
    expect((await ad.api.call('post', `/pmo-business-cases/${id}/decide`,
      { action: 'submit', reason: REASON }, { 'If-Match': '"1"' })).status).toBe(200);
    // A third admin is not the lead Sponsor/Executive: approval is refused.
    expect((await third.api.call('post', `/pmo-business-cases/${id}/decide`,
      { action: 'approve', reason: REASON }, { 'If-Match': '"2"' })).status)
      .toBeGreaterThanOrEqual(400);
    const approved = await sponsor.api.call('post', `/pmo-business-cases/${id}/decide`,
      { action: 'approve', reason: REASON }, { 'If-Match': '"2"' });
    expect(approved.status).toBe(200);
    expect(approved.body.status).toBe('approved');

    // AI draft on a fresh draft case: apply writes, undo restores.
    const draftCase = await ad.api.call('post', '/pmo-business-cases', { ...caseBody,
      title_en: 'PMI-08 AI draft case', portfolio_code: 'PF-11' });
    expect(draftCase.status).toBe(201);
    const caseId = draftCase.body.id as string;
    const ethics = { status: 'in_review', reviewer_id: sponsor.u.id,
      conflicts_declared: false, decision: 'ai drafted register',
      escalation_owner_id: sponsor.u.id,
      code_of_conduct: { version: 'v4', owner_id: sponsor.u.id,
        document_ref: 'doc:code-v4', effective_date: '2026-06-01' },
      declarations: [], conflicts: [], supplier_criteria: [],
      supplier_assessments: [] };
    const draft = await ad.api.call('post', '/pmo-business-cases/ai-drafts', {
      reason: REASON, kind: 'business_case', place: `pmo_business_cases/${caseId}`,
      target_ref: caseId, values: { ethics_review: ethics },
      owner_id: ad.u.id, sources: [{ ref: `pmo_business_cases/${caseId}` }],
      context_refs: [`pmo_business_cases/${caseId}`],
      idempotency_key: `pmi08-ai-${caseId}` });
    expect(draft.status).toBe(201);
    const draftId = draft.body.id as string;
    let v = draft.body.version as number;
    for (const action of ['submit_review', 'approve', 'apply']) {
      const r = await sponsor.api.call('post',
        `/pmo-business-cases/ai-drafts/${draftId}/decide`,
        { action, reason: REASON }, { 'If-Match': `"${v}"` });
      expect(r.status).toBe(200);
      v = r.body.version as number;
    }
    const applied = await ad.api.call('get', `/pmo-business-cases/${caseId}`);
    expect(applied.body.ethics_review.code_of_conduct.version).toBe('v4');
    const undone = await sponsor.api.call('post',
      `/pmo-business-cases/ai-drafts/${draftId}/decide`,
      { action: 'undo', reason: REASON }, { 'If-Match': `"${v}"` });
    expect(undone.status).toBe(200);
    const restored = await ad.api.call('get', `/pmo-business-cases/${caseId}`);
    expect(restored.body.ethics_review ?? null).toBeNull();
  });
});
