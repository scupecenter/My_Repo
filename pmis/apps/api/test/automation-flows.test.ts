import { randomBytes } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { beginAs, startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { type Actor, actor, plainAdmin } from './wf-helpers';

/**
 * Migration 4297 (I-1 stage 1, contract 0.15.4297, spec I-1 #3070): the HTTP surface of the automation rules Settings screen (trigger +
 * conditions + actions; the daily job calls AutomationFlowsService.runDaily). Create/update run through admin_automation_flow_save with
 * If-Match, non-admins get 403, and the fire journal claims one fire per (rule, period, target) — a second fire adds nothing.
 */
const PREFIX = `ar${randomBytes(3).toString('hex')}`;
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
  await db.query('SELECT pg_advisory_lock(7704297)');
});
afterEach(async () => {
  await db.query('SELECT pg_advisory_unlock(7704297)');
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const PATH = '/settings/automation-flows';
const RULE = {
  code: `${PREFIX}-approved`,
  name_en: 'Issue approved',
  name_ar: 'اعتماد مشكلة',
  trigger: { kind: 'state_changed', register_key: 'issues', to: ['approved'] },
  conditions: null,
  actions: [{ type: 'notify', audience: { type: 'system_admin' }, title_en: 'Issue approved: {{record}}', title_ar: 'تم اعتماد مشكلة: {{record}}', body_en: '{{record}} was approved.', body_ar: 'تم اعتماد {{record}}.' }],
  enabled: false,
};
const WEEKLY = {
  code: `${PREFIX}-weekly`,
  name_en: 'Weekly status missing',
  name_ar: 'تحديث أسبوعي مفقود',
  trigger: { kind: 'weekly_status_missing' },
  conditions: null,
  actions: [{ type: 'notify', audience: { type: 'system_admin' }, title_en: 'No weekly status: {{region}}', title_ar: 'لا يوجد تحديث أسبوعي: {{region}}', body_en: 'Week {{week}}', body_ar: 'أسبوع {{week}}' }],
  enabled: true,
};

describe('automation-flows routes (4297)', () => {
  it('lists rules with the catalogue and the reused engines, and refuses non-admins', async () => {
    const res = await admin.api.call('get', PATH);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.rules)).toBe(true);
    expect(res.body.catalogue.triggers.map((t: { kind: string }) => t.kind)).toEqual(['state_changed', 'date_reached', 'record_idle', 'weekly_status_missing', 'pmo_event', 'engine_event', 'record_event', 'scheduled', 'settings_changed']);
    expect(res.body.catalogue.states).toEqual(['submitted', 'in_review', 'approved', 'returned']);
    expect(res.body.catalogue.audiences).toContain('ball_holder');
    expect(res.body.catalogue.registers.some((r: { register_key: string }) => r.register_key === 'issues')).toBe(true);
    expect(res.body.catalogue.date_fields.some((d: { register_key: string; code: string }) => d.register_key === 'issues' && d.code === 'due_date')).toBe(true);
    expect(Array.isArray(res.body.alert_rules)).toBe(true);
    expect(res.body.alert_rules.every((r: { kind: string }) => ['weekly_status_missing', 'record_idle'].includes(r.kind))).toBe(true);
    expect(res.body.link_triggers).toHaveProperty('triggers');
    expect((await plain.api.call('get', PATH)).status).toBe(403);
    expect((await plain.api.call('post', PATH, { ...RULE, reason: 'x' })).status).toBe(403);
  });

  it('creates, then updates with If-Match (428 without it, 412 on a stale version), and audits both writes', async () => {
    const created = await admin.api.call('post', PATH, { ...RULE, reason: 'Track approved issues' });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body).toMatchObject({ version: 1 });
    const id = created.body.id as string;

    const noTag = await admin.api.call('put', `${PATH}/${id}`, { ...RULE, reason: 'Longer window' });
    expect(noTag.status).toBe(428);
    const stale = await admin.api.call('put', `${PATH}/${id}`, { ...RULE, reason: 'Longer window' }, { 'If-Match': '"99"' });
    expect(stale.status).toBe(412);
    const body2 = { ...RULE, name_en: 'Issue approved (renamed)' };
    const updated = await admin.api.call('put', `${PATH}/${id}`, { ...body2, reason: 'Rename it' }, { 'If-Match': '"1"' });
    expect(updated.status).toBe(200);
    expect(updated.body).toMatchObject({ id, version: 2 });

    const rows = await q<{ action: string; entity_id: string; reason: string }>(
      db,
      `SELECT action, entity_id, reason FROM audit_log WHERE action IN ('automation_flow_create', 'automation_flow_update') AND entity_id = $1 ORDER BY id`,
      [id],
    );
    expect(rows.map((r) => [r.action, r.reason])).toEqual([
      ['automation_flow_create', 'Track approved issues'],
      ['automation_flow_update', 'Rename it'],
    ]);
  });

  it('rejects a bad trigger, bad actions, a duplicate code, a code change and a missing reason (422)', async () => {
    const badKind = await admin.api.call('post', PATH, { ...RULE, code: `${PREFIX}-bad-kind`, trigger: { kind: 'nope' }, reason: 'Try it' });
    expect(badKind.status).toBe(422);
    const badAction = await admin.api.call('post', PATH, { ...RULE, code: `${PREFIX}-bad-action`, actions: [{ type: 'explode' }], reason: 'Try it' });
    expect(badAction.status).toBe(422);
    const badAudience = await admin.api.call('post', PATH, { ...RULE, code: `${PREFIX}-bad-aud`, actions: [{ ...RULE.actions[0], audience: { type: 'everyone' } }], reason: 'Try it' });
    expect(badAudience.status).toBe(422);
    const badConditions = await admin.api.call('post', PATH, { ...RULE, code: `${PREFIX}-bad-cond`, conditions: { op: 'and', items: [{ field: 'no_such_field', op: 'eq', value: 1 }] }, reason: 'Try it' });
    expect(badConditions.status).toBe(422);
    const weeklyCond = await admin.api.call('post', PATH, { ...WEEKLY, code: `${PREFIX}-weekly-cond`, conditions: { op: 'and', items: [] }, reason: 'Try it' });
    expect(weeklyCond.status).toBe(422);
    const noReason = await admin.api.call('post', PATH, RULE);
    expect(noReason.status).toBe(422);

    const made = await admin.api.call('post', PATH, { ...RULE, code: `${PREFIX}-dup`, reason: 'First copy' });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const dup = await admin.api.call('post', PATH, { ...RULE, code: `${PREFIX}-dup`, reason: 'Second copy' });
    expect(dup.status).toBe(422);
    const id = made.body.id as string;
    const codeChange = await admin.api.call('put', `${PATH}/${id}`, { ...RULE, code: `${PREFIX}-renamed`, reason: 'Rename the code' }, { 'If-Match': '"1"' });
    expect(codeChange.status).toBe(422);
  });

  it('previews a weekly rule without writing anything, then fires it once and logs the fire', async () => {
    const made = await admin.api.call('post', PATH, { ...WEEKLY, reason: 'Watch weekly status' });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const id = made.body.id as string;

    const preview = await admin.api.call('get', `${PATH}/${id}/preview`);
    expect(preview.status).toBe(200);
    expect(preview.body.dry_run).toBe(true);
    expect(preview.body.total).toBeGreaterThanOrEqual(0);
    const firesBefore = Number((await db.query('SELECT count(*)::int AS n FROM automation_flow_fires WHERE rule_id = $1', [id])).rows[0].n);
    expect(firesBefore).toBe(0);

    // The weekly fire targets a region (region 5 exists in the test database); the first fire notifies, the second adds nothing.
    // the fire is for the automation job only (4297 review note): run both calls inside one signed job context and commit
    await db.query('BEGIN');
    let first;
    let second;
    try {
      await beginAs(db, null, { via: 'job', jobName: 'automation_flows' });
      first = await db.query('SELECT automation_flow_fire($1::uuid, $2, $3) AS n', [id, 'week:2026-12-07', '5']);
      second = await db.query('SELECT automation_flow_fire($1::uuid, $2, $3) AS n', [id, 'week:2026-12-07', '5']);
      await db.query('COMMIT');
    } catch (e) {
      await db.query('ROLLBACK');
      throw e;
    }
    expect(Number(first.rows[0].n)).toBeGreaterThan(0);
    expect(Number(second.rows[0].n)).toBe(0);
    const fires = await db.query('SELECT period_key, target FROM automation_flow_fires WHERE rule_id = $1', [id]);
    expect(fires.rows).toEqual([{ period_key: 'week:2026-12-07', target: '5' }]);

    const log = await admin.api.call('get', `${PATH}/${id}/log`);
    expect(log.status).toBe(200);
    expect(log.body.fires).toHaveLength(1);
    expect(log.body.fires[0]).toMatchObject({ period_key: 'week:2026-12-07', target: '5' });
    const previewAfter = await admin.api.call('get', `${PATH}/${id}/preview`);
    expect(previewAfter.status).toBe(200);
    expect(previewAfter.body.targets.some((t: { period_key: string; target: string }) => t.period_key === 'week:2026-12-07' && t.target === '5')).toBe(false);
  });
  it('4297 review notes: only the job named automation_flows passes the job gate, a //host link is refused, and a delegate cannot save a rule in the database either', async () => {
    const made = await admin.api.call('post', PATH, { ...WEEKLY, code: `${PREFIX}-notes`, reason: 'Review notes' });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const id = made.body.id as string;

    // 1. the job gate: a signed job context with another job name is refused, the automation_flows job is not
    await db.query('BEGIN');
    try {
      await beginAs(db, plain.user.id, { via: 'job', jobName: 'mail_send' });
      await expect(db.query('SELECT count(*) FROM automation_flow_pending($1::uuid)', [id])).rejects.toThrow();
    } finally {
      await db.query('ROLLBACK');
    }
    await db.query('BEGIN');
    try {
      await beginAs(db, null, { via: 'job', jobName: 'automation_flows' });
      const ok = await db.query('SELECT count(*)::int AS n FROM automation_flow_pending($1::uuid)', [id]);
      expect(ok.rows[0].n).toBeGreaterThanOrEqual(0);
    } finally {
      await db.query('ROLLBACK');
    }

    // 2. an in-app link is one leading slash and a path, never //host
    const bad = await admin.api.call('post', PATH, { ...RULE, code: `${PREFIX}-slashslash`, actions: [{ ...RULE.actions[0], link: '//evil.example/x' }], reason: 'Try it' });
    expect(bad.status).toBe(422);
    const good = await admin.api.call('post', PATH, { ...RULE, code: `${PREFIX}-onepath`, actions: [{ ...RULE.actions[0], link: '/sites/abc' }], reason: 'Try it' });
    expect(good.status, JSON.stringify(good.body)).toBe(201);

    // 3. admin_automation_flow_save refuses a delegate who holds settings edit but is not a System Admin (the API door already did)
    const deleg = await actor(app, db, { level: 'admin', grants: G('admin.settings', 'view', 'edit'), regions: null, modules: null });
    await db.query('BEGIN');
    try {
      await beginAs(db, deleg.user.id, { stepupUntil: new Date(Date.now() + 60_000) });
      await expect(db.query('SELECT admin_automation_flow_save($1::jsonb, $2, NULL, NULL)', [JSON.stringify({ ...RULE, code: `${PREFIX}-deleg` }), 'delegate try'])).rejects.toThrow(/action_forbidden|System Admin|insufficient|admin/i);
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('orchestration: settings OFF by default, PMO event intake fires once and only when enabled', async () => {
    const list = await admin.api.call('get', PATH);
    expect(list.status).toBe(200);
    expect(list.body.orchestration).toMatchObject({ enabled: false, event_intake: false, assign: false, outbox: false, outbox_max_attempts: 5 });
    expect(list.body.catalogue.triggers.map((x: { kind: string }) => x.kind)).toContain('pmo_event');
    expect(list.body.catalogue.action_types).toContain('assign');

    const made = await admin.api.call('post', PATH, {
      code: `${PREFIX}-gate`, name_en: 'Gate decided', name_ar: 'قرار بوابة',
      trigger: { kind: 'pmo_event', event: 'gate_decided' }, conditions: null,
      actions: [{ type: 'notify', audience: { type: 'system_admin' }, title_en: 'Gate {{gate}}: {{decision}}', title_ar: 'بوابة {{gate}}', body_en: 'Project {{project}}', body_ar: 'مشروع {{project}}' }],
      enabled: true, reason: 'Orchestration PMO rule',
    });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const subject = JSON.stringify({ decision_id: 'dec-1', gate_key: 'g1', decision: 'go', project_id: 'prj-1' });

    // Intake OFF: emit is a no-op.
    await db.query('BEGIN');
    try {
      await beginAs(db, admin.user.id, {});
      const off = await db.query('SELECT automation_emit_event($1, $2, $3::jsonb, $4) AS j', ['pmo', 'gate_decided', subject, `${PREFIX}-dec-1`]);
      expect(off.rows[0].j.status).toBe('off');
      await db.query('COMMIT');
    } catch (e) { await db.query('ROLLBACK'); throw e; }

    const put = await admin.api.call('put', `${PATH}/orchestration-settings`, {
      enabled: true, assign: false, transition: false, create: false, fill: false, comment: false,
      escalate: false, email: false, webhook: false, event_intake: true, outbox: true,
      outbox_max_attempts: 3, outbox_retry_minutes: 5, outbox_batch: 50, reason: 'Enable orchestration intake',
    });
    expect(put.status, JSON.stringify(put.body)).toBe(200);
    expect(put.body).toMatchObject({ enabled: true, event_intake: true });

    await db.query('BEGIN');
    let first; let second;
    try {
      await beginAs(db, admin.user.id, {});
      first = await db.query('SELECT automation_emit_event($1, $2, $3::jsonb, $4) AS j', ['pmo', 'gate_decided', subject, `${PREFIX}-dec-1`]);
      second = await db.query('SELECT automation_emit_event($1, $2, $3::jsonb, $4) AS j', ['pmo', 'gate_decided', subject, `${PREFIX}-dec-1`]);
      await db.query('COMMIT');
    } catch (e) { await db.query('ROLLBACK'); throw e; }
    // Outbox ON: first emit queues + drains (fires once), the repeat is a canonical duplicate.
    expect(first.rows[0].j.status).toBe('queued');
    expect(first.rows[0].j.outbox.done).toBe(1);
    expect(second.rows[0].j.status).toBe('duplicate');
    // Cross-layer dedupe: the same occurrence under other source/event words fires nothing again.
    await db.query('BEGIN');
    try {
      await beginAs(db, admin.user.id, {});
      const cross = await db.query('SELECT automation_emit_event($1, $2, $3::jsonb, $4) AS j',
        ['approval', 'gate_decided', JSON.stringify({ decision_id: 'dec-1', occurrence_key: `${PREFIX}-dec-1` }), 'other-layer-key']);
      expect(cross.rows[0].j.status).toBe('duplicate');
      const rows = await db.query('SELECT status, attempts FROM automation_event_outbox WHERE dedupe_key = $1', [`${PREFIX}-dec-1`]);
      expect(rows.rows).toHaveLength(1);
      expect(rows.rows[0]).toMatchObject({ status: 'done', attempts: 1 });
      await db.query('COMMIT');
    } catch (e) { await db.query('ROLLBACK'); throw e; }

    // Restore OFF so other suites see the default.
    const restore = await admin.api.call('put', `${PATH}/orchestration-settings`, {
      enabled: false, assign: false, transition: false, create: false, fill: false, comment: false,
      escalate: false, email: false, webhook: false, event_intake: false, outbox: false,
      outbox_max_attempts: 5, outbox_retry_minutes: 15, outbox_batch: 100, reason: 'Restore orchestration OFF',
    });
    expect(restore.status).toBe(200);
  });

  it('settings_changed (P0-6): unified trigger, auditable, deduped, off by default', async () => {
    const made = await admin.api.call('post', PATH, {
      code: `${PREFIX}-settings`, name_en: 'PMO type changed', name_ar: 'تغيّر نوع مكتب إدارة المشاريع',
      trigger: { kind: 'settings_changed', setting_key: 'pmo.type' }, conditions: null,
      actions: [{ type: 'notify', audience: { type: 'system_admin' }, title_en: 'Setting {{setting_key}} changed', title_ar: 'تغيّر إعداد', body_en: 'Changed fields are in the audit log.', body_ar: 'الحقول المتغيرة في سجل التدقيق.' }],
      enabled: true, reason: 'settings_changed rule',
    });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const bad = await admin.api.call('post', PATH, {
      code: `${PREFIX}-settings-bad`, name_en: 'Bad', name_ar: 'سيئ',
      trigger: { kind: 'settings_changed', setting_key: 'pmo.type', key_prefix: 'pmo.' }, conditions: null,
      actions: [{ type: 'notify', audience: { type: 'system_admin' }, title_en: 'x', title_ar: 'x', body_en: 'x', body_ar: 'x' }],
      enabled: false, reason: 'both key and prefix',
    });
    expect(bad.status).toBe(422);
    const emit = async (occurrence: string) => {
      await db.query('BEGIN');
      try {
        await beginAs(db, admin.user.id, {});
        const r = await db.query(
          'SELECT automation_settings_changed_emit($1, $2::jsonb, $3::jsonb, $4, $5) AS j',
          ['pmo.type', '{"type":"controlling"}', '{"type":"directive"}', occurrence, 'P0-6 test emit']);
        await db.query('COMMIT');
        return r.rows[0].j;
      } catch (e) { await db.query('ROLLBACK'); throw e; }
    };
    // Intake OFF by default: no-op, nothing fired.
    expect((await emit(`${PREFIX}-settings-1`)).status).toBe('off');
    const put = await admin.api.call('put', `${PATH}/orchestration-settings`, {
      enabled: true, assign: false, transition: false, create: false, fill: false, comment: false,
      escalate: false, email: false, webhook: false, event_intake: true, outbox: true,
      outbox_max_attempts: 3, outbox_retry_minutes: 5, outbox_batch: 50, reason: 'Enable intake for settings_changed',
    });
    expect(put.status, JSON.stringify(put.body)).toBe(200);
    try {
      const first = await emit(`${PREFIX}-settings-1`);
      expect(first).toMatchObject({ setting_key: 'pmo.type', changed_fields: ['type'] });
      expect(first.status).toBe('queued');
      // Same occurrence again: deduped, fires nothing.
      expect((await emit(`${PREFIX}-settings-1`)).status).toBe('duplicate');
      // Auditable: the emit wrote an audit row naming the key, without values.
      const audit = await q<{ action: string; after: unknown }>(db,
        `SELECT action, after FROM audit_log WHERE action='automation_settings_changed' ORDER BY id DESC LIMIT 1`);
      expect(audit[0]?.action).toBe('automation_settings_changed');
      expect(JSON.stringify(audit[0]?.after)).toContain('pmo.type');
      expect(JSON.stringify(audit[0]?.after)).not.toContain('directive');
    } finally {
      const restore = await admin.api.call('put', `${PATH}/orchestration-settings`, {
        enabled: false, assign: false, transition: false, create: false, fill: false, comment: false,
        escalate: false, email: false, webhook: false, event_intake: false, outbox: false,
        outbox_max_attempts: 5, outbox_retry_minutes: 15, outbox_batch: 100, reason: 'Restore orchestration OFF',
      });
      expect(restore.status).toBe(200);
    }
  });

  it('governance: five automations OFF by default, complete settings save, preview and off run', async () => {
    const list = await admin.api.call('get', PATH);
    expect(list.status).toBe(200);
    expect(list.body.governance).toMatchObject({
      enabled: false,
      approval: { enabled: false, auto_approve_after_days: 0, allow_final: false },
      duplicate: { enabled: false, min_confidence: 100 },
      data_quality: { enabled: false, states: ['entry', 'in_review'] },
      quarantine: { enabled: false, allow_skipped: false },
      permission: { enabled: false, exclude_system_admins: true },
    });
    expect(list.body.governance.doors).toHaveProperty('contractor_merge');
    const preview = await admin.api.call('get', `${PATH}/governance-preview`);
    expect(preview.status, JSON.stringify(preview.body)).toBe(200);
    expect(preview.body).toMatchObject({ dry_run: true, enabled: false });
    for (const k of ['approval', 'duplicate', 'data_quality', 'quarantine', 'permission']) {
      expect(typeof preview.body[k]).toBe('number');
    }
    const cfg = { ...list.body.governance, reason: 'Keep governance OFF' };
    delete cfg.version; delete cfg.recent_runs; delete cfg.doors;
    const saved = await admin.api.call('put', `${PATH}/governance-settings`, cfg);
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body.enabled).toBe(false);
    const bad = await admin.api.call('put', `${PATH}/governance-settings`, {
      ...cfg, data_quality: { ...cfg.data_quality, states: ['approved'] }, reason: 'Bad state',
    });
    expect(bad.status).toBe(422);
    await db.query('BEGIN');
    try {
      await beginAs(db, null, { via: 'job', jobName: 'automation_flows' });
      const run = await db.query('SELECT governance_automation_run() AS j');
      expect(run.rows[0].j).toMatchObject({ enabled: false, total: 0 });
      await db.query('ROLLBACK');
    } catch (e) { await db.query('ROLLBACK'); throw e; }
    const audit = await q<{ action: string }>(db,
      `SELECT action FROM audit_log WHERE action='governance_automation_settings_update' ORDER BY id DESC LIMIT 1`);
    expect(audit[0]?.action).toBe('governance_automation_settings_update');
  });
});
