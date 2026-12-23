import { randomBytes, randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { beginAs, startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { type Actor, actor, plainAdmin } from './wf-helpers';

/**
 * OPS-01..OPS-05 (migration 99980): echo/ping-pong guard on the one event
 * intake, field-conflict policy + manual review queue, saga/compensation
 * ledger, scoped service identities + ownership transfer, and dry-run
 * before activation. HTTP surface plus the database doors connectors call.
 */
const PREFIX = `ops${randomBytes(3).toString('hex')}`;
const PATH = '/settings/automation-reliability';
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
  await db.query('SELECT pg_advisory_lock(77099980)');
});
afterEach(async () => {
  await db.query('SELECT pg_advisory_unlock(77099980)');
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const settings = {
  enabled: true, echo_guard_enabled: true, default_max_hop_depth: 8, max_hop_depth_ceiling: 32,
  conflict_default_strategy: 'manual_review', conflict_review_sla_hours: 72,
  saga_max_attempts_default: 3, saga_retry_minutes: 15, saga_compensation_alert: true,
  ownership_transfer_enabled: true, dry_run_max_targets: 500,
  dry_run_required_before_activation: false, dry_run_valid_hours: 24,
};

describe('automation reliability OPS-01..05 (99980)', () => {
  it('board + complete settings from the screen, non-admins refused', async () => {
    const board = await admin.api.call('get', PATH);
    expect(board.status, JSON.stringify(board.body)).toBe(200);
    expect(board.body.settings).toMatchObject({ echo_guard_enabled: true, conflict_default_strategy: 'manual_review' });
    expect(board.body.catalogue.strategies).toEqual(['pmis_wins', 'external_wins', 'manual_review']);
    expect(board.body.catalogue.identity_scopes).toContain('integration.sync');
    expect((await plain.api.call('get', PATH)).status).toBe(403);

    const saved = await admin.api.call('put', `${PATH}/settings`, { ...settings, default_max_hop_depth: 6, reason: 'Tighten hop depth' });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body.default_max_hop_depth).toBe(6);
    const restored = await admin.api.call('put', `${PATH}/settings`, { ...settings, reason: 'Restore hop depth' });
    expect(restored.status).toBe(200);
    const audit = await q<{ action: string }>(db,
      `SELECT action FROM audit_log WHERE action = 'automation_reliability_settings_update' ORDER BY id DESC LIMIT 1`);
    expect(audit[0]?.action).toBe('automation_reliability_settings_update');
  });

  it('OPS-01: hop limit and ping-pong cycle are suppressed and journalled, a repeat is a duplicate', async () => {
    const corr = randomUUID();
    const check = (body: Record<string, unknown>) => admin.api.call('post', `${PATH}/event-guard/checks`, body);
    const base = { correlation_id: corr, source: 'erp', event: 'record_updated', subject_key: `${PREFIX}-rec-1` };

    const first = await check({ ...base, origin_actor: 'erp', actor: 'erp', hop_depth: 0, max_hop_depth: 4 });
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body.decision).toBe('accepted');

    const repeat = await check({ ...base, origin_actor: 'erp', actor: 'erp', hop_depth: 0, max_hop_depth: 4 });
    expect(repeat.body.decision).toBe('duplicate');

    const hop1 = await check({ ...base, origin_actor: 'erp', actor: 'pmis', hop_depth: 1, max_hop_depth: 4 });
    expect(hop1.body.decision).toBe('accepted');

    // A -> B -> A: erp re-enters its own correlation at a deeper hop.
    const echo = await check({ ...base, origin_actor: 'erp', actor: 'erp', hop_depth: 2, max_hop_depth: 4 });
    expect(echo.body.decision).toBe('suppressed_echo');
    expect(echo.body.accepted).toBe(false);

    const over = await check({ ...base, origin_actor: 'erp', actor: 'jira', hop_depth: 5, max_hop_depth: 4 });
    expect(over.body.decision).toBe('suppressed_hop');

    const journal = await q<{ decision: string }>(db,
      `SELECT decision FROM automation_event_journal WHERE correlation_id = $1 ORDER BY created_at`, [corr]);
    expect(journal.map((r) => r.decision)).toEqual(
      ['accepted', 'duplicate', 'accepted', 'suppressed_echo', 'suppressed_hop']);
  });

  it('OPS-01: the one intake door stamps the envelope and suppresses the echo without firing', async () => {
    const corr = randomUUID();
    await db.query('BEGIN');
    try {
      await beginAs(db, admin.user.id, {});
      const emit = (actorName: string, hop: number, dedupe: string) => db.query(
        'SELECT automation_emit_event($1, $2, $3::jsonb, $4) AS j',
        ['erp', 'record_updated',
          JSON.stringify({ record_id: `${PREFIX}-r2`, origin_actor: 'erp', actor: actorName, correlation_id: corr, hop_depth: hop, max_hop_depth: 4 }),
          dedupe]);
      const first = await emit('erp', 0, `${PREFIX}-emit-1`);
      expect(['off', 'queued', 'duplicate']).toContain(first.rows[0].j.status);
      expect(first.rows[0].j.guard.decision).toBe('accepted');
      await emit('pmis', 1, `${PREFIX}-emit-2`);
      const echo = await emit('erp', 2, `${PREFIX}-emit-3`);
      expect(echo.rows[0].j.status).toBe('suppressed_echo');
      await db.query('COMMIT');
    } catch (e) { await db.query('ROLLBACK'); throw e; }
  });

  it('OPS-02: per-field policy resolves, manual fields queue once and a decision returns the chosen value', async () => {
    const connector = `${PREFIX}-erp`;
    for (const policy of [
      { connector_key: connector, record_type: 'site', field_key: 'name', strategy: 'pmis_wins' },
      { connector_key: connector, record_type: 'site', field_key: 'status', strategy: 'external_wins' },
      { connector_key: connector, record_type: 'site', field_key: null, strategy: 'manual_review' },
    ]) {
      const made = await admin.api.call('post', `${PATH}/conflict-policies`, { ...policy, enabled: true, reason: 'Conflict policy' });
      expect(made.status, JSON.stringify(made.body)).toBe(201);
    }
    const evaluated = await admin.api.call('post', `${PATH}/conflicts`, {
      connector_key: connector, record_type: 'site', record_id: `${PREFIX}-site-1`,
      fields: {
        name: { pmis: 'Alpha', external: 'Beta' },
        status: { pmis: 'open', external: 'closed' },
        owner: { pmis: 'user-a', external: 'user-b' },
        region: { pmis: 5, external: 5 },
      },
    });
    expect(evaluated.status, JSON.stringify(evaluated.body)).toBe(200);
    expect(evaluated.body.resolved).toEqual({ name: 'Alpha', status: 'closed', region: 5 });
    expect(evaluated.body.queued_for_review).toBe(1);

    // Evaluating again reuses the one open queue row.
    const again = await admin.api.call('post', `${PATH}/conflicts`, {
      connector_key: connector, record_type: 'site', record_id: `${PREFIX}-site-1`,
      fields: { owner: { pmis: 'user-a', external: 'user-c' } },
    });
    expect(again.body.queued_for_review).toBe(1);
    const queued = await q<{ id: string; external_value: string }>(db,
      `SELECT id, external_value FROM integration_conflict_review
        WHERE connector_key = $1 AND status = 'pending'`, [connector]);
    expect(queued).toHaveLength(1);
    expect(queued[0]?.external_value).toBe('user-c');

    const decided = await admin.api.call('post', `${PATH}/conflict-review/${queued[0]!.id}/decisions`,
      { choice: 'external', reason: 'External owner is correct' });
    expect(decided.status, JSON.stringify(decided.body)).toBe(200);
    expect(decided.body).toMatchObject({ status: 'approved_external', field: 'owner', chosen_value: 'user-c' });

    const board = await admin.api.call('get', PATH);
    expect(board.body.review_queue.some((x: { id: string }) => x.id === queued[0]!.id)).toBe(false);
  });

  it('OPS-03: retry limit starts reverse compensation, outcomes close the saga', async () => {
    const started = await admin.api.call('post', `${PATH}/sagas`, {
      code: `${PREFIX}-sync`,
      steps: [
        { step_key: 'create', compensation_key: 'delete_created' },
        { step_key: 'link', compensation_key: 'unlink', max_attempts: 2 },
        { step_key: 'notify' },
      ],
    });
    expect(started.status, JSON.stringify(started.body)).toBe(201);
    const id = started.body.id as string;

    const ok = await admin.api.call('post', `${PATH}/sagas/${id}/step-results`, { step_key: 'create', ok: true });
    expect(ok.body).toMatchObject({ status: 'running', next_step: 'link' });

    const retry = await admin.api.call('post', `${PATH}/sagas/${id}/step-results`,
      { step_key: 'link', ok: false, error: 'timeout' });
    expect(retry.body).toMatchObject({ status: 'running', retry: true, attempts: 1 });

    const exhausted = await admin.api.call('post', `${PATH}/sagas/${id}/step-results`,
      { step_key: 'link', ok: false, error: 'timeout again' });
    expect(exhausted.body).toMatchObject({ status: 'compensating', failed_step: 'link', compensating_steps: 1 });

    const steps = await q<{ step_key: string; status: string }>(db,
      `SELECT step_key, status FROM automation_saga_steps WHERE saga_id = $1 ORDER BY seq`, [id]);
    expect(steps).toEqual([
      { step_key: 'create', status: 'compensating' },
      { step_key: 'link', status: 'failed' },
      { step_key: 'notify', status: 'skipped' },
    ]);

    const compensated = await admin.api.call('post', `${PATH}/sagas/${id}/compensation-results`,
      { step_key: 'create', ok: true });
    expect(compensated.body).toMatchObject({ status: 'compensated' });
  });

  it('OPS-04: scoped identity fails closed and ownership transfer never widens scopes', async () => {
    const code = `${PREFIX}-job`;
    const made = await admin.api.call('post', `${PATH}/service-identities`, {
      code, name_en: 'Night sync', name_ar: 'مزامنة ليلية',
      owner_user_id: plain.user.id, fallback_owner_user_id: admin.user.id,
      scopes: ['integration.sync', 'jobs.run'], enabled: true, reason: 'Scheduled sync identity',
    });
    expect(made.status, JSON.stringify(made.body)).toBe(201);

    const allowed = await admin.api.call('post', `${PATH}/service-identities/${code}/authorizations`,
      { scope: 'integration.sync' });
    expect(allowed.body).toMatchObject({ allowed: true });
    const denied = await admin.api.call('post', `${PATH}/service-identities/${code}/authorizations`,
      { scope: 'reports.export' });
    expect(denied.body).toMatchObject({ allowed: false, reason: 'scope_not_granted' });
    const badScope = await admin.api.call('post', `${PATH}/service-identities`, {
      code: `${PREFIX}-bad`, name_en: 'Bad', name_ar: 'سيئ', scopes: ['admin.everything'],
      enabled: true, reason: 'Bad scope try',
    });
    expect(badScope.status).toBe(422);

    const jobCode = `${PREFIX}_nightly`;
    const ownership = await admin.api.call('put', `${PATH}/job-ownership`, {
      job_code: jobCode, owner_user_id: plain.user.id, fallback_owner_user_id: admin.user.id,
      service_identity_id: made.body.id, reason: 'Nightly job ownership',
    });
    expect(ownership.status, JSON.stringify(ownership.body)).toBe(200);

    const moved = await admin.api.call('post', `${PATH}/ownership-transfers`,
      { user_id: plain.user.id, reason: 'Owner left the project' });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    expect(moved.body).toMatchObject({ moved_jobs: 1, moved_identities: 1, pooled: 0 });

    const after = await q<{ owner_user_id: string; scopes: string[] }>(db,
      `SELECT owner_user_id, scopes FROM automation_service_identities WHERE code = $1`, [code]);
    expect(after[0]?.owner_user_id).toBe(admin.user.id);
    expect(after[0]?.scopes).toEqual(['integration.sync', 'jobs.run']);
    const jobOwner = await q<{ owner_user_id: string }>(db,
      `SELECT owner_user_id FROM automation_job_ownership WHERE job_code = $1`, [jobCode]);
    expect(jobOwner[0]?.owner_user_id).toBe(admin.user.id);
  });

  it('OPS-05: dry-run reports affected records and would-send notifications, executing nothing', async () => {
    const rule = await admin.api.call('post', '/settings/automation-flows', {
      code: `${PREFIX}-weekly`, name_en: 'Weekly missing', name_ar: 'أسبوعي مفقود',
      trigger: { kind: 'weekly_status_missing' }, conditions: null,
      actions: [{ type: 'notify', audience: { type: 'system_admin' },
        title_en: 'Weekly status missing', title_ar: 'الحالة الأسبوعية مفقودة',
        body_en: 'Region {{region}}', body_ar: 'المنطقة {{region}}' }],
      enabled: false, reason: 'Dry-run rule',
    });
    expect(rule.status, JSON.stringify(rule.body)).toBe(201);

    const firesBefore = await q<{ n: number }>(db,
      `SELECT count(*)::int AS n FROM automation_flow_fires WHERE rule_id = $1`, [rule.body.id]);
    const dry = await admin.api.call('post', `${PATH}/dry-runs`, { rule_id: rule.body.id });
    expect(dry.status, JSON.stringify(dry.body)).toBe(200);
    expect(dry.body).toMatchObject({ dry_run: true, executed: false });
    expect(typeof dry.body.target_count).toBe('number');
    expect(Array.isArray(dry.body.targets)).toBe(true);
    expect(dry.body.notification_count).toBeGreaterThanOrEqual(0);

    const firesAfter = await q<{ n: number }>(db,
      `SELECT count(*)::int AS n FROM automation_flow_fires WHERE rule_id = $1`, [rule.body.id]);
    expect(firesAfter[0]?.n).toBe(firesBefore[0]?.n);

    const check = await admin.api.call('get', `${PATH}/rules/${rule.body.id}/activation-check`);
    expect(check.status).toBe(200);
    expect(check.body.allowed).toBe(true);
    expect(check.body.last_dry_run_at).not.toBeNull();
  });

  it('OPS-05: with the gate on, activation without a fresh dry-run is refused in the database', async () => {
    const rule = await admin.api.call('post', '/settings/automation-flows', {
      code: `${PREFIX}-gated`, name_en: 'Gated rule', name_ar: 'قاعدة مقيدة',
      trigger: { kind: 'weekly_status_missing' }, conditions: null,
      actions: [{ type: 'notify', audience: { type: 'system_admin' },
        title_en: 'Weekly', title_ar: 'أسبوعي', body_en: 'Region {{region}}', body_ar: 'المنطقة {{region}}' }],
      enabled: false, reason: 'Gated rule',
    });
    expect(rule.status, JSON.stringify(rule.body)).toBe(201);
    const on = await admin.api.call('put', `${PATH}/settings`,
      { ...settings, dry_run_required_before_activation: true, reason: 'Require dry-run' });
    expect(on.status).toBe(200);
    try {
      await expect(db.query('UPDATE automation_flows SET enabled = true WHERE id = $1', [rule.body.id]))
        .rejects.toThrow(/dry-run required/);
      const dry = await admin.api.call('post', `${PATH}/dry-runs`, { rule_id: rule.body.id });
      expect(dry.status).toBe(200);
      await db.query('UPDATE automation_flows SET enabled = true WHERE id = $1', [rule.body.id]);
      const rows = await q<{ enabled: boolean }>(db,
        `SELECT enabled FROM automation_flows WHERE id = $1`, [rule.body.id]);
      expect(rows[0]?.enabled).toBe(true);
    } finally {
      await admin.api.call('put', `${PATH}/settings`, { ...settings, reason: 'Restore dry-run gate off' });
    }
  });
});
