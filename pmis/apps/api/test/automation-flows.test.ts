import { randomBytes } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { beginAs, restoreAutomationOrchestrationOff, startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { type Actor, actor, makeSite, plainAdmin } from './wf-helpers';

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
  // Restore OFF before releasing the lock, even when the test failed above
  // its own restore: a leaked ON queues every parallel suite's core writes.
  // The orchestration switch is one shared row on the shared test database: a test that fails
  // after turning it on must not leave the intake on for the parallel suites (on #4058 one
  // failed assertion left it on for the rest of the run, so every later settings change and
  // event queued through the intake and unrelated suites timed out). Restore OFF here, before
  // releasing the lock, whatever the test did.
  try {
    await restoreAutomationOrchestrationOff(db);
    if (admin) {
      const list = await admin.api.call('get', '/settings/automation-flows');
      if (list.status === 200 && list.body.orchestration?.enabled) {
        const restore = await admin.api.call('put', '/settings/automation-flows/orchestration-settings', {
          enabled: false, assign: false, transition: false, create: false, fill: false, comment: false,
          escalate: false, email: false, webhook: false, event_intake: false, outbox: false,
          outbox_max_attempts: 5, outbox_retry_minutes: 15, outbox_batch: 100, reason: 'Restore orchestration OFF after test',
        });
        expect(restore.status).toBe(200);
      }
    }
  } finally {
    await db.query('SELECT pg_advisory_unlock(7704297)');
  }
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
    expect(res.body.catalogue.triggers.map((t: { kind: string }) => t.kind)).toEqual(['state_changed', 'date_reached', 'record_idle', 'version_created', 'weekly_status_missing', 'pmo_event', 'engine_event', 'record_event', 'scheduled', 'settings_changed']);
    expect(res.body.catalogue.states).toEqual(['submitted', 'in_review', 'approved', 'returned']);
    expect(res.body.catalogue.audiences).toEqual(['system_admin', 'module', 'group', 'role', 'ball_holder', 'entry_holders', 'explicit']);
    expect(res.body.catalogue.registers.some((r: { register_key: string }) => r.register_key === 'issues')).toBe(true);
    // Negative: the 7 matrix-only definitions (enabled=false) never appear as operational registers.
    for (const k of ['procurement_hlc', 'permits_hse_te', 'permits_hse_acq', 'permits_hse_om', 'quality_te', 'site_creation', 'daily_plan']) {
      expect(res.body.catalogue.registers.some((r: { register_key: string }) => r.register_key === k), k).toBe(false);
      expect(res.body.catalogue.date_fields.some((d: { register_key: string }) => d.register_key === k), k).toBe(false);
      expect(res.body.catalogue.fields.some((d: { register_key: string }) => d.register_key === k), k).toBe(false);
    }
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
    // The drain is global: while orchestration is ON the event-coverage
    // triggers queue parallel suites' core writes into the same batch, so
    // the count is at least this event; its own row is exact below.
    // The drain is global on the shared database, so its done count can include a parallel
    // suite's pending row; this event's own row is asserted done with one attempt below.
    expect(first.rows[0].j.outbox.done).toBeGreaterThanOrEqual(1);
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

  it('six intake channels end-to-end: event gate plus the five daily-scan kinds, one gate, no side path (decision 335)', async () => {
    // The six intake channels: (1) the one event gate automation_emit_event (pmo_event, engine_event,
    // record_event, settings_changed) and (2-6) the daily pending scan (state_changed, date_reached,
    // record_idle, weekly_status_missing, scheduled). gate_decided and settings_changed are proved in the
    // two tests above; this test proves the remaining kinds and that neither side can enter through the
    // other door: event rules have no pending rows, daily rules fire nothing when emitted, and only the
    // signed automation_flows job (or the intake) can fire.
    const notify = (kind: string) => [{
      type: 'notify', audience: { type: 'system_admin' },
      title_en: `${PREFIX} ${kind} {{record}}`, title_ar: `${PREFIX} ${kind} {{record}}`,
      body_en: `${kind} fired for {{record}}`, body_ar: `${kind} fired for {{record}}`,
    }];
    const mk = async (suffix: string, trigger: Record<string, unknown>): Promise<string> => {
      const made = await admin.api.call('post', PATH, {
        code: `${PREFIX}-${suffix}`, name_en: `Six channels ${suffix}`, name_ar: `Six channels ${suffix}`,
        trigger, conditions: null, actions: notify(suffix), enabled: true, reason: 'Six-channel end-to-end proof',
      });
      expect(made.status, JSON.stringify(made.body)).toBe(201);
      return made.body.id as string;
    };
    // A sparse register with a date field, so the pending scan (500 per rule) certainly carries our records.
    const reg = (await db.query(
      `SELECT d.register_key, f.code AS date_field FROM register_definitions d
       JOIN register_fields f ON f.register_key = d.register_key AND f.field_type = 'date'
       WHERE d.is_active
       ORDER BY (SELECT count(*) FROM register_records r WHERE r.register_key = d.register_key), d.register_key
       LIMIT 1`)).rows[0] as { register_key: string; date_field: string };
    const today = (await db.query('SELECT cal_today()::text AS d')).rows[0].d as string;
    const site = await makeSite(db, 5, { prefix: 'AUTO6' });
    const approved = (await db.query(
      `INSERT INTO register_records (entity_id, version_no, register_key, site_id, region_id, is_global, state, is_current, data, approved_at)
       VALUES (gen_random_uuid(), 1, $1, $2, 5, false, 'approved', true, $3::jsonb, now()) RETURNING id`,
      [reg.register_key, site.id, JSON.stringify({ [reg.date_field]: today, title: `${PREFIX} approved` })])).rows[0].id as string;
    const idle = (await db.query(
      `INSERT INTO register_records (entity_id, version_no, register_key, site_id, region_id, is_global, state, is_current, data, created_at, updated_at)
       VALUES (gen_random_uuid(), 1, $1, $2, 5, false, 'entry', false, $3::jsonb, now() - interval '3 days', now() - interval '2 days') RETURNING id`,
      [reg.register_key, site.id, JSON.stringify({ title: `${PREFIX} idle` })])).rows[0].id as string;
    // The weekly channel target is an existing region with no weekly status this week, taken
    // from the pending scan itself below: inserting a private region would pollute the shared
    // test database for every suite that lists the 7 contract regions.

    const daily = {
      state_changed: await mk('state', { kind: 'state_changed', register_key: reg.register_key, to: ['approved'] }),
      date_reached: await mk('date', { kind: 'date_reached', register_key: reg.register_key, date_field: reg.date_field, days_before: 0, days_after: 0 }),
      record_idle: await mk('idle', { kind: 'record_idle', register_key: reg.register_key, state: 'entry', days: 1 }),
      weekly_status_missing: await mk('weekly6', { kind: 'weekly_status_missing' }),
      scheduled: await mk('sched', { kind: 'scheduled', every_hours: 1 }),
    };
    const event = {
      pmo_event: await mk('demand', { kind: 'pmo_event', event: 'demand_accepted' }),
      engine_event: await mk('engine', { kind: 'engine_event', source: `${PREFIX}_engine`, event: `${PREFIX}_done` }),
      record_event: await mk('record', { kind: 'record_event', register_key: reg.register_key, event: 'created' }),
    };
    const allIds = [...Object.values(daily), ...Object.values(event)];
    // 99982 armed_at: state_changed only sees versions changed after the rule was switched on (no flood of old records).
    await db.query('UPDATE register_records SET updated_at = now() WHERE id = $1', [approved]);
    const notes = async (suffix: string): Promise<number> =>
      Number((await db.query(`SELECT count(*)::int AS n FROM notifications WHERE kind = 'alert_rule' AND title LIKE $1`, [`${PREFIX} ${suffix}%`])).rows[0].n);
    const firesOf = async (id: string): Promise<number> =>
      Number((await db.query('SELECT count(*)::int AS n FROM automation_flow_fires WHERE rule_id = $1', [id])).rows[0].n);

    try {
      // Channels 2-6, sender side: the daily scan lists each rule with its own target; the event rules
      // list nothing there (they enter only through the gate).
      await db.query('BEGIN');
      try {
        await beginAs(db, null, { via: 'job', jobName: 'automation_flows' });
        const pending = (await db.query(
          'SELECT rule_id, period_key, target FROM automation_flows_pending() WHERE rule_id = ANY($1::uuid[])', [allIds])).rows as
          { rule_id: string; period_key: string; target: string }[];
        const byRule = new Map<string, { period_key: string; target: string }[]>();
        for (const p of pending) byRule.set(p.rule_id, [...(byRule.get(p.rule_id) ?? []), p]);
        expect(byRule.get(daily.state_changed)?.some((p) => p.target === approved && p.period_key.startsWith('state:approved:'))).toBe(true);
        expect(byRule.get(daily.date_reached)).toContainEqual({ rule_id: daily.date_reached, period_key: `due:${today}`, target: approved });
        expect(byRule.get(daily.record_idle)?.some((p) => p.target === idle && p.period_key === `day:${today}`)).toBe(true);
        const weeklyPending = (byRule.get(daily.weekly_status_missing) ?? [])
          .filter((p) => p.period_key.startsWith('week:'));
        expect(weeklyPending.length).toBeGreaterThan(0);
        const weeklyRegion = weeklyPending[0]!.target;
        expect(byRule.get(daily.scheduled)?.some((p) => p.target === 'schedule' && p.period_key.startsWith('sched:'))).toBe(true);
        for (const id of Object.values(event)) expect(byRule.get(id) ?? []).toHaveLength(0);

        // Consumer side: firing each pending target notifies once; the same fire again adds nothing.
        const targets: Record<string, { period_key: string; target: string }> = {
          state: byRule.get(daily.state_changed)!.find((p) => p.target === approved)!,
          date: byRule.get(daily.date_reached)!.find((p) => p.target === approved)!,
          idle: byRule.get(daily.record_idle)!.find((p) => p.target === idle)!,
          weekly6: byRule.get(daily.weekly_status_missing)!.find((p) => p.target === weeklyRegion)!,
          sched: byRule.get(daily.scheduled)![0]!,
        };
        const dailyIds: Record<string, string> = {
          state: daily.state_changed, date: daily.date_reached, idle: daily.record_idle,
          weekly6: daily.weekly_status_missing, sched: daily.scheduled,
        };
        for (const [suffix, t] of Object.entries(targets)) {
          const first = await db.query('SELECT automation_flow_fire($1::uuid, $2, $3) AS n', [dailyIds[suffix], t.period_key, t.target]);
          expect(Number(first.rows[0].n), suffix).toBeGreaterThan(0);
          const second = await db.query('SELECT automation_flow_fire($1::uuid, $2, $3) AS n', [dailyIds[suffix], t.period_key, t.target]);
          expect(Number(second.rows[0].n), suffix).toBe(0);
        }
        await db.query('COMMIT');
      } catch (e) { await db.query('ROLLBACK'); throw e; }
      for (const [suffix, id] of Object.entries({
        state: daily.state_changed, date: daily.date_reached, idle: daily.record_idle,
        weekly6: daily.weekly_status_missing, sched: daily.scheduled,
      })) {
        expect(await firesOf(id!), suffix).toBe(1);
        expect(await notes(suffix), suffix).toBeGreaterThan(0);
      }

      // No side path: a plain signed-in user and another signed job are both refused the fire door.
      for (const ctx of [{ user: plain.user.id, over: {} }, { user: null, over: { via: 'job', jobName: 'mail_send' } }]) {
        await db.query('BEGIN');
        try {
          await beginAs(db, ctx.user, ctx.over as never);
          await expect(db.query('SELECT automation_flow_fire($1::uuid, $2, $3)', [daily.scheduled, 'sched:side', 'schedule'])).rejects.toThrow();
        } finally { await db.query('ROLLBACK'); }
      }
      expect(await firesOf(daily.scheduled!)).toBe(1);

      // Channel 1, the one event gate: OFF intake is a no-op for every event kind.
      const emits: [string, string, Record<string, unknown>, string][] = [
        ['pmo', 'demand_accepted', { demand_id: `${PREFIX}-demand-1`, project_id: `${PREFIX}-prj` }, `${PREFIX}-demand-1`],
        [`${PREFIX}_engine`, `${PREFIX}_done`, { subject_id: `${PREFIX}-engine-1` }, `${PREFIX}-engine-1`],
        ['register', 'created', { register_key: reg.register_key, record_id: approved }, `${PREFIX}-record-1`],
      ];
      const emit = async (source: string, ev: string, subject: Record<string, unknown>, dedupe: string) => {
        await db.query('BEGIN');
        try {
          await beginAs(db, admin.user.id, {});
          const r = await db.query('SELECT automation_emit_event($1, $2, $3::jsonb, $4) AS j', [source, ev, JSON.stringify(subject), dedupe]);
          await db.query('COMMIT');
          return r.rows[0].j as { status: string; outbox?: { done?: number } };
        } catch (e) { await db.query('ROLLBACK'); throw e; }
      };
      for (const [source, ev, subject, dedupe] of emits) {
        expect((await emit(source, ev, subject, dedupe)).status).toBe('off');
      }
      for (const id of Object.values(event)) expect(await firesOf(id)).toBe(0);

      const put = await admin.api.call('put', `${PATH}/orchestration-settings`, {
        enabled: true, assign: false, transition: false, create: false, fill: false, comment: false,
        escalate: false, email: false, webhook: false, event_intake: true, outbox: true,
        outbox_max_attempts: 3, outbox_retry_minutes: 5, outbox_batch: 50, reason: 'Enable intake for six-channel proof',
      });
      expect(put.status, JSON.stringify(put.body)).toBe(200);
      try {
        // Each event kind fires once through the gate, a repeat is a canonical duplicate, and the same
        // occurrence under other source/event words fires nothing again (one gate per occurrence).
        for (const [source, ev, subject, dedupe] of emits) {
          const first = await emit(source, ev, subject, dedupe);
          expect(first.status, ev).toBe('queued');
          // Global drain, as above: at least this event, its own row exact.
          // Global drain count on the shared database (see above); own fire asserted below.
          expect(first.outbox?.done, ev).toBeGreaterThanOrEqual(1);
          expect((await emit(source, ev, subject, dedupe)).status, ev).toBe('duplicate');
          expect((await emit('approval', ev, { ...subject, occurrence_key: dedupe }, `${dedupe}-other-layer`)).status, ev).toBe('duplicate');
          const own = await db.query('SELECT status, attempts FROM automation_event_outbox WHERE dedupe_key = $1', [dedupe]);
          expect(own.rows, ev).toHaveLength(1);
          expect(own.rows[0], ev).toMatchObject({ status: 'done', attempts: 1 });
        }
        // The daily kinds have no event door: emitting their words fires no daily rule again.
        const dailyFiresBefore = await Promise.all(Object.values(daily).map(firesOf));
        await emit('daily', 'state_changed', { register_key: reg.register_key, record_id: approved }, `${PREFIX}-daily-side-door`);
        expect(await Promise.all(Object.values(daily).map(firesOf))).toEqual(dailyFiresBefore);
      } finally {
        const restore = await admin.api.call('put', `${PATH}/orchestration-settings`, {
          enabled: false, assign: false, transition: false, create: false, fill: false, comment: false,
          escalate: false, email: false, webhook: false, event_intake: false, outbox: false,
          outbox_max_attempts: 5, outbox_retry_minutes: 15, outbox_batch: 100, reason: 'Restore orchestration OFF',
        });
        expect(restore.status).toBe(200);
      }
      for (const [suffix, id] of Object.entries({ demand: event.pmo_event, engine: event.engine_event, record: event.record_event })) {
        expect(await firesOf(id!), suffix).toBe(1);
        expect(await notes(suffix), suffix).toBeGreaterThan(0);
        const log = await admin.api.call('get', `${PATH}/${id}/log`);
        expect(log.status).toBe(200);
        expect(log.body.fires).toHaveLength(1);
      }
    } finally {
      // Leave no enabled proof rule behind for other suites.
      const list = await admin.api.call('get', PATH);
      type RuleRow = { id: string; code: string; name_en: string; name_ar: string; trigger: unknown; conditions: unknown; actions: unknown; version: number };
      for (const rule of (list.body.rules as RuleRow[]).filter((r) => allIds.includes(r.id))) {
        const off = await admin.api.call('put', `${PATH}/${rule.id}`,
          { code: rule.code, name_en: rule.name_en, name_ar: rule.name_ar, trigger: rule.trigger,
            conditions: rule.conditions, actions: rule.actions, enabled: false, reason: 'Disable six-channel proof rule' },
          { 'If-Match': `"${rule.version}"` });
        expect(off.status, JSON.stringify(off.body)).toBe(200);
      }
    }
  });


  it('99982 starters: four seeded OFF cross-register rules, preview of a switched-off rule writes nothing', async () => {
    const list = await admin.api.call('get', PATH);
    expect(list.status).toBe(200);
    type Starter = { id: string; code: string; trigger: Record<string, unknown>; actions: { audience?: { type?: string } }[]; enabled: boolean; is_starter: boolean; armed_at: string | null };
    const starters = (list.body.rules as Starter[]).filter((r) => r.is_starter);
    expect(starters.map((r) => r.code).sort()).toEqual(['starter-idle-entry', 'starter-late-approval', 'starter-returned', 'starter-weekly-status']);
    for (const r of starters) {
      expect(r.enabled, r.code).toBe(false);
      expect(r.armed_at, r.code).toBeNull();
    }
    const byCode = new Map(starters.map((r) => [r.code, r]));
    expect(byCode.get('starter-late-approval')!.trigger).toEqual({ kind: 'record_idle', state: 'in_approval', days: 3 });
    expect(byCode.get('starter-late-approval')!.actions[0]?.audience?.type).toBe('ball_holder');
    expect(byCode.get('starter-idle-entry')!.trigger).toEqual({ kind: 'record_idle', state: 'entry', days: 14 });
    expect(byCode.get('starter-idle-entry')!.actions[0]?.audience?.type).toBe('entry_holders');
    expect(byCode.get('starter-returned')!.trigger).toEqual({ kind: 'state_changed', to: ['returned'] });
    expect(byCode.get('starter-weekly-status')!.trigger).toEqual({ kind: 'weekly_status_missing' });
    // Simulation of a switched-off starter: dry run, targets counted, no fire row written.
    const idle = byCode.get('starter-idle-entry')!;
    const preview = await admin.api.call('get', `${PATH}/${idle.id}/preview`);
    expect(preview.status, JSON.stringify(preview.body)).toBe(200);
    expect(preview.body).toMatchObject({ dry_run: true, enabled: false, is_starter: true });
    expect(typeof preview.body.total).toBe('number');
    const fires = await db.query('SELECT count(*)::int AS n FROM automation_flow_fires WHERE rule_id = $1', [idle.id]);
    expect(fires.rows[0].n).toBe(0);
  });

  it('99982 cross-register + version_created + armed_at: old records never flood, new versions fire once', async () => {
    const reg = (await db.query(
      `SELECT d.register_key FROM register_definitions d WHERE d.is_active
       ORDER BY (SELECT count(*) FROM register_records r WHERE r.register_key = d.register_key), d.register_key LIMIT 1`)).rows[0] as { register_key: string };
    const site = await makeSite(db, 5, { prefix: 'AUTO82' });
    const oldRec = (await db.query(
      `INSERT INTO register_records (entity_id, version_no, register_key, site_id, region_id, is_global, state, is_current, data, created_at, updated_at)
       VALUES (gen_random_uuid(), 1, $1, $2, 5, false, 'entry', false, $3::jsonb, now() - interval '30 days', now() - interval '30 days') RETURNING id`,
      [reg.register_key, site.id, JSON.stringify({ title: `${PREFIX} old version` })])).rows[0].id as string;
    const notify = [{ type: 'notify', audience: { type: 'entry_holders' }, title_en: `${PREFIX} version {{record}}`, title_ar: `${PREFIX} version {{record}}`, body_en: 'New version in {{register}}', body_ar: 'New version in {{register}}' }];
    // Cross-register (no register_key) with conditions is refused; date_reached still needs its register;
    // entry_holders on a trigger with no record is refused.
    const crossCond = await admin.api.call('post', PATH, {
      code: `${PREFIX}-cross-cond`, name_en: 'Cross cond', name_ar: 'Cross cond',
      trigger: { kind: 'version_created' }, conditions: { op: 'and', items: [] }, actions: notify, enabled: false, reason: 'Cross conditions refused',
    });
    expect(crossCond.status).toBe(422);
    const dateNoReg = await admin.api.call('post', PATH, {
      code: `${PREFIX}-date-noreg`, name_en: 'Date no register', name_ar: 'Date no register',
      trigger: { kind: 'date_reached', date_field: 'due_date', days_before: 1 }, conditions: null, actions: notify, enabled: false, reason: 'Date needs register',
    });
    expect(dateNoReg.status).toBe(422);
    const weeklyEntry = await admin.api.call('post', PATH, {
      code: `${PREFIX}-weekly-entry`, name_en: 'Weekly entry', name_ar: 'Weekly entry',
      trigger: { kind: 'weekly_status_missing' }, conditions: null, actions: notify, enabled: false, reason: 'Entry holders need a record',
    });
    expect(weeklyEntry.status).toBe(422);

    const made = await admin.api.call('post', PATH, {
      code: `${PREFIX}-version-created`, name_en: 'Any new version', name_ar: 'Any new version',
      trigger: { kind: 'version_created' }, conditions: null, actions: notify, enabled: true, reason: 'Cross-register version rule',
    });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const id = made.body.id as string;
    try {
      const list = await admin.api.call('get', PATH);
      const row = (list.body.rules as { id: string; armed_at: string | null; is_starter: boolean }[]).find((r) => r.id === id)!;
      expect(row.armed_at).not.toBeNull();
      expect(row.is_starter).toBe(false);
      const newRec = (await db.query(
        `INSERT INTO register_records (entity_id, version_no, register_key, site_id, region_id, is_global, state, is_current, data)
         VALUES (gen_random_uuid(), 1, $1, $2, 5, false, 'entry', false, $3::jsonb) RETURNING id`,
        [reg.register_key, site.id, JSON.stringify({ title: `${PREFIX} new version` })])).rows[0].id as string;
      await db.query('BEGIN');
      try {
        await beginAs(db, null, { via: 'job', jobName: 'automation_flows' });
        const pending = (await db.query('SELECT period_key, target FROM automation_flow_pending($1::uuid)', [id])).rows as { period_key: string; target: string }[];
        expect(pending.some((p) => p.target === oldRec)).toBe(false);
        expect(pending).toContainEqual({ period_key: 'version_created', target: newRec });
        const first = await db.query('SELECT automation_flow_fire($1::uuid, $2, $3) AS n', [id, 'version_created', newRec]);
        const second = await db.query('SELECT automation_flow_fire($1::uuid, $2, $3) AS n', [id, 'version_created', newRec]);
        expect(Number(second.rows[0].n)).toBe(0);
        void first;
        await db.query('COMMIT');
      } catch (e) { await db.query('ROLLBACK'); throw e; }
      // entry_holders resolves exactly through reg_entry_holders(register, region).
      const pair = (await db.query(
        `SELECT d.register_key, g.id AS region_id FROM register_definitions d CROSS JOIN regions g
         WHERE d.is_active ORDER BY d.register_key, g.id LIMIT 1`)).rows[0] as { register_key: string; region_id: number };
      await db.query('BEGIN');
      try {
        await beginAs(db, null, { via: 'job', jobName: 'automation_flows' });
        const got = (await db.query(
          `SELECT user_id::text AS id FROM automation_flow_recipients('{"type":"entry_holders"}'::jsonb, $1, NULL, '{}'::jsonb, $2) ORDER BY 1`,
          [pair.region_id, pair.register_key])).rows.map((r: { id: string }) => r.id);
        const want = (await db.query(
          `SELECT e.user_id::text AS id FROM reg_entry_holders($1, $2) e
           JOIN users ux ON ux.id = e.user_id AND ux.status = 'active' AND ux.deleted_at IS NULL AND NOT ux.is_break_glass ORDER BY 1`,
          [pair.register_key, pair.region_id])).rows.map((r: { id: string }) => r.id);
        expect(got).toEqual([...new Set(want)]);
        await db.query('COMMIT');
      } catch (e) { await db.query('ROLLBACK'); throw e; }
      // The record Automations tab: fired + watching for a reader of the record, 404 otherwise.
      const tab = await admin.api.call('get', `/register-records/${newRec}/automations`);
      expect(tab.status, JSON.stringify(tab.body)).toBe(200);
      expect(tab.body.register_key).toBe(reg.register_key);
      expect((tab.body.fired as { code: string }[]).some((f) => f.code === `${PREFIX}-version-created`)).toBe(true);
      expect((tab.body.watching as { code: string }[]).some((w) => w.code === `${PREFIX}-version-created`)).toBe(true);
      expect((tab.body.watching as { code: string }[]).some((w) => w.code === 'starter-idle-entry')).toBe(false);
      const missing = await admin.api.call('get', '/register-records/00000000-0000-4000-8000-000000000099/automations');
      expect(missing.status).toBe(404);
      const badId = await admin.api.call('get', '/register-records/not-a-uuid/automations');
      expect(badId.status).toBe(422);
    } finally {
      const list = await admin.api.call('get', PATH);
      const row = (list.body.rules as { id: string; code: string; name_en: string; name_ar: string; trigger: unknown; conditions: unknown; actions: unknown; version: number }[]).find((r) => r.id === id);
      if (row) {
        const off = await admin.api.call('put', `${PATH}/${id}`,
          { code: row.code, name_en: row.name_en, name_ar: row.name_ar, trigger: row.trigger, conditions: row.conditions, actions: row.actions, enabled: false, reason: 'Disable 99982 proof rule' },
          { 'If-Match': `"${row.version}"` });
        expect(off.status, JSON.stringify(off.body)).toBe(200);
        const after = await admin.api.call('get', PATH);
        const offRow = (after.body.rules as { id: string; armed_at: string | null }[]).find((r) => r.id === id)!;
        expect(offRow.armed_at).toBeNull();
      }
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

describe('AUTO-12/17 task actions and link rules (999608/999609)', () => {
  it('migration mirrors identical; doors, ledgers and OFF seed present', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    for (const name of ['999608_automation_task_actions', '999609_link_rules_open_draft', '999610_automation_task_legacy_chain_retire']) {
      const sql = readFileSync(
        join(__dirname, `../prisma/migrations/${name}/migration.sql`), 'utf8');
      const mirror = readFileSync(join(__dirname, `../../../db/sql/${name}.sql`), 'utf8');
      expect(mirror).toBe(sql);
      expect(sql).not.toContain('pg_get_functiondef');
      expect(sql).not.toContain('pmis_definer');
    }
    const task = readFileSync(
      join(__dirname, '../prisma/migrations/999608_automation_task_actions/migration.sql'), 'utf8');
    expect(task).toContain('automation_flow_task_actions');
    expect(task).toContain('admin_automation_flow_save_v2');
    expect(task).toContain('multi_level_requires_human');
    const link = readFileSync(
      join(__dirname, '../prisma/migrations/999609_link_rules_open_draft/migration.sql'), 'utf8');
    expect(link).toContain('link_rule_open_drafts');
    expect(link).toContain('register_chain_rules_convert');
    expect(link).toContain("'issues', 'risks'");
    const svc = readFileSync(
      join(__dirname, '../src/jobs/automation-flows.service.ts'), 'utf8');
    expect(svc).toContain("'task_create', 'task_complete'");
    expect(svc).toContain('automation_flow_task_actions_drain()');
    const tail = readFileSync(
      join(__dirname, '../prisma/migrations/999610_automation_task_legacy_chain_retire/migration.sql'), 'utf8');
    expect(tail).toContain('999610 legacy delegate');
    expect(tail).toContain('register_chain_rules_retire');
    expect(tail).toContain('DROP TABLE public.register_chain_rules');
    expect(svc).toContain('automation_task_bind()');
  });
});
