import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { type Actor, actor, makeSite, plainAdmin } from './wf-helpers';

/**
 * Migration 0342: the HTTP surface of the alert-rules Settings screen (the engine itself is covered in alert-rules.test.ts). The catalogue
 * comes with the list, create/update run through admin_alert_rule_save with If-Match, and non-admins get 403. The matrix lock serialises
 * the suite against the other register/settings suites on the shared database.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let plain: Actor;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  plain = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
});
beforeEach(async () => {
  await db.query('SELECT pg_advisory_lock(770202)');
});
afterEach(async () => {
  await db.query('SELECT pg_advisory_unlock(770202)');
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const PATH = '/settings/alert-rules';
const RULE = {
  code: 'issues-idle-30',
  kind: 'record_idle',
  params: { register_key: 'issues', state: 'open', days: 30 },
  audience: { type: 'system_admin' },
  title_en: 'Issue idle {{days}} days',
  title_ar: 'بلاغ خامد {{days}} يوم',
  body_en: 'Record {{record}} has been in {{state}} for {{days}} days.',
  body_ar: 'السجل {{record}} في حالة {{state}} منذ {{days}} يوم.',
  link: '/registers/issues',
  enabled: false,
};

describe('alert-rules routes (0342)', () => {
  it('lists rules with the kind/register catalogue, and refuses non-admins', async () => {
    const res = await admin.api.call('get', PATH);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.rules)).toBe(true);
    expect(res.body.catalogue.kinds.map((k: { kind: string }) => k.kind)).toEqual(['weekly_status_missing', 'record_idle', 'kpi_threshold', 'advance_unsettled', 'invoice_due_soon', 'link_orphans', 'sla_breach', 'link_empty', 'dlp_ending', 'result_failed', 'date_approaching', 'wiki_verification_due', 'stock_below_reorder', 'region_progress_drop', 'stuck_site', 'task_overdue', 'contractor_rejection_spike', 'link_conflict', 'data_gaps', 'company_doc_expiry', 'report_threshold', 'pmo_evm_variance', 'pmo_risk_threshold', 'pmo_gate_due', 'pmo_benefits_review_due', 'pmo_budget_overrun', 'pmo_capacity_crisis']);
    const dfs = res.body.catalogue.date_fields as { register_key: string; code: string }[];
    expect(dfs.some((d) => d.register_key === 'permits_hse' && d.code === 'valid_to')).toBe(true);
    expect(dfs.some((d) => d.register_key === 'contractors' && d.code === 'contract_end')).toBe(true);
    expect(dfs.some((d) => d.register_key === 'contractors' && d.code === 'safety_cert_expiry')).toBe(true);
    expect(dfs.some((d) => d.register_key === 'invoices' && d.code === 'due_date')).toBe(true);
    expect(res.body.catalogue.kpis.some((k: { code: string }) => k.code === 'sla_breach')).toBe(true);
    expect(res.body.catalogue.registers.some((r: { register_key: string }) => r.register_key === 'issues')).toBe(true);
    // Negative: matrix-only definitions never appear in the operational catalogue.
    for (const k of ['procurement_hlc', 'permits_hse_te', 'permits_hse_acq', 'permits_hse_om', 'quality_te', 'site_creation', 'daily_plan']) {
      expect(res.body.catalogue.registers.some((r: { register_key: string }) => r.register_key === k), k).toBe(false);
    }

    expect((await plain.api.call('get', PATH)).status).toBe(403);
    expect((await plain.api.call('post', PATH, { ...RULE, reason: 'x' })).status).toBe(403);
  });

  it('creates, then updates with If-Match (428 without it, 412 on a stale version), and audits both writes', async () => {
    const created = await admin.api.call('post', PATH, { ...RULE, reason: 'Track stale issues' });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ version: 1 });
    const id = created.body.id as string;

    const noTag = await admin.api.call('put', `${PATH}/${id}`, { ...RULE, reason: 'Longer window' });
    expect(noTag.status).toBe(428);
    const stale = await admin.api.call('put', `${PATH}/${id}`, { ...RULE, reason: 'Longer window' }, { 'If-Match': '"99"' });
    expect(stale.status).toBe(412);
    const body2 = { ...RULE, params: { ...RULE.params, days: 45 } };
    const updated = await admin.api.call('put', `${PATH}/${id}`, { ...body2, reason: 'Longer window' }, { 'If-Match': '"1"' });
    expect(updated.status).toBe(200);
    expect(updated.body).toMatchObject({ id, version: 2 });

    const rows = await q<{ action: string; entity_id: string; reason: string }>(
      db,
      `SELECT action, entity_id, reason FROM audit_log WHERE action IN ('alert_rule_create', 'alert_rule_update') AND entity_id = $1 ORDER BY id`,
      [id],
    );
    expect(rows.map((r) => [r.action, r.reason])).toEqual([
      ['alert_rule_create', 'Track stale issues'],
      ['alert_rule_update', 'Longer window'],
    ]);
  });

  it('rejects an unknown kind, bad params and a bad audience (422) with field paths', async () => {
    const badKind = await admin.api.call('post', PATH, { ...RULE, kind: 'nope', reason: 'Try it' });
    expect(badKind.status).toBe(422);
    const badDays = await admin.api.call('post', PATH, { ...RULE, params: { ...RULE.params, days: 0 }, reason: 'Try it' });
    expect(badDays.status).toBe(422);
    const badAudience = await admin.api.call('post', PATH, { ...RULE, audience: { type: 'everyone' }, reason: 'Try it' });
    expect(badAudience.status).toBe(422);
    const noReason = await admin.api.call('post', PATH, RULE);
    expect(noReason.status).toBe(422);
  });

  it('validates link_conflict params like link_orphans and counts conflicts per declared link', async () => {
    const ok = (await db.query(`SELECT alert_rule_params_errs('link_conflict', '{"min_rows": 2}'::jsonb) AS e`)).rows[0].e as unknown[];
    expect(ok).toHaveLength(0);
    const bad = (await db.query(`SELECT alert_rule_params_errs('link_conflict', '{"min_rows": 0}'::jsonb) AS e`)).rows[0].e as unknown[];
    expect(bad.length).toBeGreaterThan(0);
    const rows = (await db.query(`SELECT conflict_rows, rows_with_value FROM register_link_conflicts()`)).rows as { conflict_rows: string; rows_with_value: string }[];
    for (const r of rows) expect(Number(r.conflict_rows)).toBeLessThanOrEqual(Number(r.rows_with_value));
  });

  it('DIRECT-ACT-49 (9995): deviation scope needs an explicit project, test alert records, delete is audited, non-admin refused', async () => {
    const created = await admin.api.call('post', PATH, { ...RULE, code: 'deviation-scope-49', reason: 'Deviation scope rule' });
    expect(created.status).toBe(201);
    const id = created.body.id as string;
    expect((await plain.api.call('put', `${PATH}/${id}/deviation-scope`, { project_id: null, reason: 'nope nope' })).status).toBe(403);
    const saved = await admin.api.call('put', `${PATH}/${id}/deviation-scope`, { project_id: null, exception_report_key: 'exception', notification_type: 'alert_rule', reason: 'Set deviation scope' });
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ exception_report_key: 'exception', notification_type: 'alert_rule' });
    expect(String(saved.body.link)).toContain('report=exception');
    const scope = await admin.api.call('get', `${PATH}/${id}/deviation-scope`);
    expect(scope.status).toBe(200);
    expect(JSON.stringify(scope.body)).not.toMatch(/secret|password|token/i);
    const tested = await admin.api.call('post', `${PATH}/${id}/test-alert`, { reason: 'Test deviation alert' });
    expect(tested.status).toBe(200);
    expect(['ok', 'blocked', 'failed']).toContain(tested.body.test_status);
    const deleted = await admin.api.call('delete', `${PATH}/${id}`, { reason: 'Delete deviation rule' });
    expect(deleted.status).toBe(200);
    expect(deleted.body).toMatchObject({ deleted: true });
    const rows = await q<{ action: string }>(db, `SELECT action FROM audit_log WHERE entity_id = $1 AND action LIKE 'deviation_alert%' ORDER BY id`, [id]);
    expect(rows.map((r) => r.action)).toEqual(['deviation_alert_settings_save', 'deviation_alert_tested', 'deviation_alert_delete']);
  });

  it('DIRECT-ACT-49 engine scope: project A fires, project B and no project never do (threshold, metric, gates, benefits, pending/cooldown/link)', async () => {
    const tag = Date.now().toString(36);
    const projA = (await db.query(`INSERT INTO projects (code, name_en) VALUES ($1, 'deviation A') RETURNING id`, [`D49A${tag}`.toUpperCase()])).rows[0].id as string;
    const projB = (await db.query(`INSERT INTO projects (code, name_en) VALUES ($1, 'deviation B') RETURNING id`, [`D49B${tag}`.toUpperCase()])).rows[0].id as string;
    const siteA1 = await makeSite(db, 5, { prefix: 'D49' });
    const siteA2 = await makeSite(db, 5, { prefix: 'D49' });
    const siteB = await makeSite(db, 5, { prefix: 'D49' });
    await db.query(`UPDATE sites SET project_id = $1 WHERE id = ANY($2::uuid[])`, [projA, [siteA1.id, siteA2.id]]);
    await db.query(`UPDATE sites SET project_id = $1 WHERE id = $2`, [projB, siteB.id]);

    const mk = async (code: string, kind: string, params: Record<string, unknown>, projectId: string | null) => {
      const created = await admin.api.call('post', PATH, {
        code, kind, params, audience: { type: 'system_admin' },
        title_en: `D49 ${code} {{value}}`, title_ar: `D49 ${code} {{value}}`,
        body_en: `D49 ${code} fired {{value}}`, body_ar: `D49 ${code} {{value}}`,
        link: '/reports/library', enabled: true, reason: 'Deviation A/B rule',
      });
      expect(created.status).toBe(201);
      const id = created.body.id as string;
      if (projectId) {
        const scoped = await admin.api.call('put', `${PATH}/${id}/deviation-scope`, {
          project_id: projectId, exception_report_key: 'exception', notification_type: 'alert_rule', reason: 'Scope deviation rule',
        });
        expect(scoped.status).toBe(200);
        expect(String(scoped.body.link)).toContain(`project_id=${projectId}`);
      }
      return id;
    };
    const hits = async (id: string) =>
      (await db.query(`SELECT target FROM report_alert_hits WHERE rule = $1 ORDER BY fired_at`, [id])).rows as { target: string }[];
    const fires = async (id: string) =>
      Number((await db.query(`SELECT count(*)::int AS n FROM alert_rule_fires WHERE rule_id = $1`, [id])).rows[0].n);

    // threshold: A has 2 sites (gt 1 fires), B has 1 (never), unscoped never
    const thr = { source: 'sites', metric: 'count', op: 'gt', value: 1, pending_minutes: 0, cooldown_hours: 24, channels: 'in_app' };
    const thrA = await mk(`dev49-thr-a-${tag}`, 'report_threshold', thr, projA);
    const thrB = await mk(`dev49-thr-b-${tag}`, 'report_threshold', thr, projB);
    const thrNone = await mk(`dev49-thr-none-${tag}`, 'report_threshold', thr, null);
    expect(Number((await db.query(`SELECT report_threshold_measure('sites', 'count', $1::uuid) AS m`, [projA])).rows[0].m)).toBe(2);
    expect(Number((await db.query(`SELECT report_threshold_measure('sites', 'count', $1::uuid) AS m`, [projB])).rows[0].m)).toBe(1);
    expect((await db.query(`SELECT report_threshold_measure('sites', 'count') AS m`)).rows[0].m).toBeNull();

    // PMO metric: the value is read for 'project:<id>' only
    for (const [proj, value] of [[projA, 10], [projB, 0]] as const) {
      await db.query(
        `INSERT INTO pmo_metric_values (scope_key, metric_key, ref_date, value, inputs_hash, project_id)
         VALUES ($1, 'project_count', CURRENT_DATE, $2, 'dev49', $3)
         ON CONFLICT (scope_key, metric_key, ref_date) DO UPDATE SET value = EXCLUDED.value, project_id = EXCLUDED.project_id`,
        [`project:${proj}`, value, proj],
      );
    }
    const met = { metric: 'project_count', op: 'gt', value: 5, pending_minutes: 0, cooldown_hours: 24, channels: 'in_app' };
    const metA = await mk(`dev49-met-a-${tag}`, 'pmo_evm_variance', met, projA);
    const metB = await mk(`dev49-met-b-${tag}`, 'pmo_evm_variance', met, projB);
    const metNone = await mk(`dev49-met-none-${tag}`, 'pmo_evm_variance', met, null);

    // gates: one due gate for project A only
    await db.query(
      `INSERT INTO pmo_gate_due_dates (gate_key, subject_kind, subject_id, due_date, status, created_by)
       VALUES ('plan', 'project', $1, CURRENT_DATE, 'open', $2)
       ON CONFLICT (gate_key, subject_kind, subject_id) DO UPDATE SET due_date = EXCLUDED.due_date, status = 'open'`,
      [projA, admin.user.id],
    );
    const gate = { op: 'gte', value: 1, window_days: 7, pending_minutes: 0, cooldown_hours: 24, channels: 'in_app' };
    const gateA = await mk(`dev49-gate-a-${tag}`, 'pmo_gate_due', gate, projA);
    const gateB = await mk(`dev49-gate-b-${tag}`, 'pmo_gate_due', gate, projB);
    const gateNone = await mk(`dev49-gate-none-${tag}`, 'pmo_gate_due', gate, null);

    // benefits: one due review on a site of project A only (the review links
    // to a real current benefit of the same site, as 9628 requires)
    const benefit = (await db.query(
      `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
       VALUES (gen_random_uuid(), 'benefits_realization', NULL, $1, 5, false, true, 'entry', 1, 2, 0, $2, $3::jsonb) RETURNING entity_id`,
      [siteA1.id, admin.user.id, JSON.stringify({
        benefit_code: `D49-${tag}`, title: 'Deviation benefit', business_owner: admin.user.id,
        next_review_date: new Date().toISOString().slice(0, 10),
      })],
    )).rows[0].entity_id as string;
    await db.query(
      `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
       VALUES (gen_random_uuid(), 'benefit_reviews', NULL, $1, 5, false, true, 'entry', 1, 2, 0, $2, $3::jsonb)`,
      [siteA1.id, admin.user.id, JSON.stringify({
        benefit_id: benefit, review_date: new Date().toISOString().slice(0, 10),
        next_review_date: new Date().toISOString().slice(0, 10), review_outcome: 'OnTrack', realized_value: 1,
      })],
    );
    const benA = await mk(`dev49-ben-a-${tag}`, 'pmo_benefits_review_due', gate, projA);
    const benB = await mk(`dev49-ben-b-${tag}`, 'pmo_benefits_review_due', gate, projB);
    const benNone = await mk(`dev49-ben-none-${tag}`, 'pmo_benefits_review_due', gate, null);

    // pending clocks are keyed by project too
    const pendA = await mk(`dev49-pend-a-${tag}`, 'report_threshold', { ...thr, value: 0, pending_minutes: 1440 }, projA);
    const pendB = await mk(`dev49-pend-b-${tag}`, 'report_threshold', { ...thr, value: 0, pending_minutes: 1440 }, projB);

    await db.query(`SELECT alert_rules_run(CURRENT_DATE) AS n`);

    expect((await hits(thrA)).map((h) => h.target)).toEqual([`project:${projA}:sites`]);
    expect((await hits(metA)).map((h) => h.target)).toEqual([`project:${projA}:project_count`]);
    expect((await hits(gateA)).map((h) => h.target)).toEqual([`project:${projA}:gates`]);
    expect((await hits(benA)).map((h) => h.target)).toEqual([`project:${projA}:benefits`]);
    for (const id of [thrB, thrNone, metB, metNone, gateB, gateNone, benB, benNone]) {
      expect(await hits(id)).toEqual([]);
      expect(await fires(id)).toBe(0);
    }
    const pend = async (id: string) =>
      ((await db.query(`SELECT target FROM report_alert_pending WHERE rule = $1`, [id])).rows as { target: string }[]).map((r) => r.target);
    expect(await pend(pendA)).toEqual([`project:${projA}:sites`]);
    expect(await pend(pendB)).toEqual([`project:${projB}:sites`]);
    // the notification link is the exception report of project A, never B
    const links = (await db.query(
      `SELECT DISTINCT link FROM notifications WHERE kind = 'alert_rule' AND link LIKE $1`, [`%project_id=${projA}%`],
    )).rows as { link: string }[];
    expect(links.length).toBeGreaterThan(0);
    for (const l of links) expect(l.link).toContain('report=exception');
    const linksB = (await db.query(
      `SELECT count(*)::int AS n FROM notifications WHERE kind = 'alert_rule' AND link LIKE $1 AND title LIKE 'D49 %'`, [`%project_id=${projB}%`],
    )).rows[0].n;
    expect(Number(linksB)).toBe(0);
    // cooldown/dedupe by project: a second run the same day adds no A hit
    await db.query(`SELECT alert_rules_run(CURRENT_DATE) AS n`);
    expect(await hits(thrA)).toHaveLength(1);
    expect(await hits(metA)).toHaveLength(1);
  });
});
