import { randomBytes, randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { EVENT_COVERAGE_REGISTRY, EVENT_COVERAGE_SOURCES, AUTOMATION_ENGINE_PRIORITY, engineConflictPolicy, engineDispatchPlan, parseEngineConflictSettings, resolveEngineConflicts } from '../src/jobs/event-coverage-registry';
import { RULE_ENGINE_KEYS, TOWER_DEFAULTS, orderedEngines, normalizeTowerSettings } from '../src/automation-tower/engine-adapters';
import { beginAs, restoreAutomationOrchestrationOff, startApp, superDb } from './helpers';
import { type Actor, plainAdmin } from './wf-helpers';

/**
 * Event Coverage Registry (99965): every core unit emits through the one
 * intake automation_emit_event into the transactional Outbox. Proven, not
 * claimed: the DB seed equals the TypeScript registry, every coverage
 * trigger is installed on its core table, the Settings surface returns the
 * live coverage, and real core writes (approval, finance, notification,
 * report, document, calendar) land Outbox rows in the same transaction,
 * exactly once per state, and nothing while orchestration is OFF.
 */
const PREFIX = `ec${randomBytes(3).toString('hex')}`;
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
});
beforeEach(async () => { await db.query('SELECT pg_advisory_lock(7704297)'); });
afterEach(async () => {
  // Restore OFF before releasing the lock, even when the test failed above
  // its own restore: a leaked ON queues every parallel suite's core writes.
  try {
    await restoreAutomationOrchestrationOff(db);
  } finally {
    await db.query('SELECT pg_advisory_unlock(7704297)');
  }
});
afterAll(async () => { await db.end(); await app.close(); });

async function setOrchestration(on: boolean) {
  const put = await admin.api.call('put', '/settings/automation-flows/orchestration-settings', {
    enabled: on, assign: false, transition: false, create: false, fill: false, comment: false,
    escalate: false, email: false, webhook: false, event_intake: on, outbox: on,
    outbox_max_attempts: 3, outbox_retry_minutes: 5, outbox_batch: 50,
    reason: on ? 'Enable event coverage proof' : 'Restore orchestration OFF',
  });
  expect(put.status, JSON.stringify(put.body)).toBe(200);
}

describe('event coverage registry (99965)', () => {
  it('DB seed equals the TypeScript registry and every emitter is present', async () => {
    const rows = (await db.query(
      `SELECT unit, source, events, emitter_kind, emitter_ref, table_name, sort_order
         FROM automation_event_coverage_registry ORDER BY sort_order`)).rows;
    expect(rows).toEqual(EVENT_COVERAGE_REGISTRY.map((u) => ({
      unit: u.unit, source: u.source, events: u.events, emitter_kind: u.emitterKind,
      emitter_ref: u.emitterRef, table_name: u.tableName, sort_order: u.sortOrder,
    })));
    expect(EVENT_COVERAGE_SOURCES).toEqual(
      ['pmo', 'approval', 'task', 'register', 'finance', 'integration', 'notification', 'report', 'document', 'calendar', 'settings', 'daily_plan',
       'om_operations', 'om_oss', 'om_energy', 'om_telemetry', 'om_permits', 'om_ptw', 'om_windows', 'om_connector', 'om_decommission_refresh', 'om_handover', 'om_core']);

    const triggers = (await db.query(
      `SELECT c.relname AS table_name FROM pg_trigger tr JOIN pg_class c ON c.oid = tr.tgrelid
        WHERE tr.tgname = 'automation_event_coverage_emit' AND NOT tr.tgisinternal ORDER BY 1`)).rows
      .map((r: { table_name: string }) => r.table_name);
    expect(triggers).toEqual(EVENT_COVERAGE_REGISTRY
      .filter((u) => u.emitterKind === 'coverage_trigger').map((u) => u.tableName).sort());

    const list = await admin.api.call('get', '/settings/automation-flows');
    expect(list.status).toBe(200);
    expect(list.body.catalogue.engine_sources).toEqual(EVENT_COVERAGE_SOURCES);
    expect(list.body.event_coverage.intake).toBe('automation_emit_event');
    expect(list.body.event_coverage.units).toHaveLength(23);
    expect(list.body.event_coverage.units.every((u: { emitter_present: boolean }) => u.emitter_present)).toBe(true);
  });

  it('real core writes land Outbox rows once per state; OFF queues nothing', async () => {
    const writes: Array<{ source: string; event: string; sql: string; params: unknown[] }> = [
      { source: 'approval', event: 'approval.changed',
        sql: `INSERT INTO approval_decisions (id, area, subject_table, decision, actor_id) VALUES ($1,'coverage','coverage','approved',$2)`,
        params: [randomUUID(), admin.user.id] },
      { source: 'finance', event: 'finance.changed',
        sql: `INSERT INTO pmo_ledger_entries (id, source, entry_ref, entry_date, amount, currency, created_by) VALUES ($1,'manual',$2,'2026-12-24',10,'LYD',$3)`,
        params: [randomUUID(), `${PREFIX}-ledger`, admin.user.id] },
      { source: 'notification', event: 'notification.created',
        sql: `INSERT INTO notifications (id, user_id, kind, title) VALUES ($1,$2,'coverage','Coverage proof')`,
        params: [randomUUID(), admin.user.id] },
      { source: 'report', event: 'report.changed',
        sql: `INSERT INTO pmo_report_runs (id, owner_id, report_key, idempotency_key) VALUES ($1,$2,'coverage',$3)`,
        params: [randomUUID(), admin.user.id, `${PREFIX}-report`] },
      { source: 'document', event: 'document.changed',
        sql: `INSERT INTO document_engine_jobs (id, kind, stage, owner_id) VALUES ($1,'export','generated',$2)`,
        params: [randomUUID(), admin.user.id] },
      { source: 'calendar', event: 'calendar.changed',
        sql: `INSERT INTO connect_meetings (id, title, starts_at, ends_at, created_by) VALUES ($1,'Coverage proof','2026-12-24T10:00:00Z','2026-12-24T11:00:00Z',$2)`,
        params: [randomUUID(), admin.user.id] },
      { source: 'daily_plan', event: 'daily_plan.changed',
        sql: `INSERT INTO daily_plans (id, region_id, plan_date, created_by)
              SELECT $1, id, DATE '2099-01-01' + (floor(random() * 3000))::int, $2 FROM regions ORDER BY id LIMIT 1`,
        params: [randomUUID(), admin.user.id] },
    ];
    const ids = writes.map((w) => w.params[0] as string);
    const outboxFor = async () => (await db.query(
      `SELECT source, event, status, subject->>'record_id' AS record_id FROM automation_event_outbox
        WHERE subject->>'record_id' = ANY($1::text[]) ORDER BY source`, [ids])).rows;

    // OFF by default: the core write succeeds and queues nothing.
    await db.query('BEGIN');
    try {
      await beginAs(db, admin.user.id, {});
      await db.query(writes[0]!.sql, writes[0]!.params);
      await db.query('COMMIT');
    } catch (e) { await db.query('ROLLBACK'); throw e; }
    expect(await outboxFor()).toEqual([]);

    await setOrchestration(true);
    try {
      await db.query('BEGIN');
      try {
        await beginAs(db, admin.user.id, {});
        for (const w of writes.slice(1)) await db.query(w.sql, w.params);
        // A real change to the approval row emits its new state exactly once;
        // repeating the same state emits nothing new (canonical dedupe).
        await db.query(`UPDATE approval_decisions SET decision = 'returned' WHERE id = $1`, [ids[0]]);
        await db.query(`UPDATE approval_decisions SET decision = 'returned' WHERE id = $1`, [ids[0]]);
        await db.query('COMMIT');
      } catch (e) { await db.query('ROLLBACK'); throw e; }
    } finally {
      await setOrchestration(false);
    }

    const rows = await outboxFor();
    expect(rows.map((r: { source: string; event: string }) => [r.source, r.event]).sort()).toEqual(
      writes.map((w) => [w.source, w.event]).sort());
    // Queue outcome taxonomy (12734): a coverage event no flow listens to
    // terminates as auditable no_listener, never silently done; either
    // terminal outcome proves the row was dispatched exactly once.
    expect(rows.every((r: { status: string }) => ['done', 'no_listener'].includes(r.status))).toBe(true);

    // DELETE coverage (12734): deleting a covered core row emits its
    // .deleted event through the same intake, exactly once.
    await setOrchestration(true);
    try {
      await db.query('BEGIN');
      try {
        await beginAs(db, admin.user.id, {});
        await db.query('DELETE FROM connect_meetings WHERE id = $1', [ids[5]]);
        await db.query('COMMIT');
      } catch (e) { await db.query('ROLLBACK'); throw e; }
    } finally {
      await setOrchestration(false);
    }
    const deleted = (await db.query(
      `SELECT source, event, status FROM automation_event_outbox
        WHERE subject->>'record_id' = $1 AND event = 'calendar.deleted'`, [ids[5]])).rows;
    expect(deleted).toHaveLength(1);
    expect(deleted[0]).toMatchObject({ source: 'calendar', event: 'calendar.deleted' });
    expect(['done', 'no_listener']).toContain(deleted[0].status);
  });
  it('orders the four engines and suppresses conflicting data reactions', () => {
    expect(AUTOMATION_ENGINE_PRIORITY.map((e) => e.engine)).toEqual(['link_triggers', 'derive_rules', 'automation_flows', 'alert_rules']);
    const r = resolveEngineConflicts([
      { engine: 'automation_flows', target: 'x', field: 'due', refId: 'f1' },
      { engine: 'link_triggers', target: 'x', field: 'due', refId: 'l1' },
      { engine: 'alert_rules', target: 'x', field: 'due', refId: 'a1' },
    ]);
    expect(r.accepted.map((x) => x.refId)).toEqual(['l1', 'a1']);
    expect(r.suppressed.map((x) => x.refId)).toEqual(['f1']);
  });
  it('one canonical priority in settings defaults, adapters and conflict resolution (item 29)', () => {
    expect(RULE_ENGINE_KEYS).toEqual(AUTOMATION_ENGINE_PRIORITY.map((e) => e.engine));
    expect(orderedEngines(normalizeTowerSettings(null)).map((a) => a.key))
      .toEqual(AUTOMATION_ENGINE_PRIORITY.map((e) => e.engine));
    for (const e of AUTOMATION_ENGINE_PRIORITY) {
      expect(TOWER_DEFAULTS.engines[e.engine].priority).toBe(e.priority);
    }
    // One event, four engines, one deterministic outcome; loser audited.
    const r = resolveEngineConflicts([
      { engine: 'alert_rules', target: 'x', field: 'due', value: '2027-01-01', refId: 'a1' },
      { engine: 'automation_flows', target: 'x', field: 'due', value: '2027-01-01', refId: 'f1' },
      { engine: 'derive_rules', target: 'x', field: 'due', value: '2027-01-01', refId: 'd1' },
      { engine: 'link_triggers', target: 'x', field: 'due', value: '2027-01-01', refId: 'l1' },
    ]);
    expect(r.accepted.map((x) => x.refId)).toEqual(['l1', 'a1']);
    expect(r.suppressed.map((x) => x.refId)).toEqual(['d1', 'f1']);
    expect(r.audit.filter((a) => a.decision === 'suppressed').map((a) => [a.refId, a.reason, a.winnerRefId]))
      .toEqual([['d1', 'conflict', 'l1'], ['f1', 'conflict', 'l1']]);
    // Echo/duplicate guard: the same notification twice fires once.
    const dup = resolveEngineConflicts([
      { engine: 'alert_rules', target: 'x', field: 'due', value: 'v', refId: 'a1' },
      { engine: 'alert_rules', target: 'x', field: 'due', value: 'v', refId: 'a2' },
    ]);
    expect(dup.accepted.map((x) => x.refId)).toEqual(['a1']);
    expect(dup.audit[1]).toMatchObject({ refId: 'a2', decision: 'suppressed', reason: 'duplicate' });
    // Disabling an engine in settings removes it from resolution, rest intact.
    const off = resolveEngineConflicts([
      { engine: 'link_triggers', target: 'x', field: 'due', refId: 'l1' },
      { engine: 'derive_rules', target: 'x', field: 'due', refId: 'd1' },
    ], { enabled: { link_triggers: false } });
    expect(off.accepted.map((x) => x.refId)).toEqual(['d1']);
    expect(off.audit[0]).toMatchObject({ refId: 'l1', reason: 'disabled' });
    // The tower-served policy is the same resolver under live settings.
    const policy = engineConflictPolicy();
    expect(policy.order.map((e) => e.engine)).toEqual(['link_triggers', 'derive_rules', 'automation_flows', 'alert_rules']);
    expect(policy.accepted).toEqual(['link_triggers', 'alert_rules']);
    expect(policy.suppressed).toEqual(['derive_rules', 'automation_flows']);
    const reprioritised = engineConflictPolicy({ priority: { automation_flows: 1 }, enabled: { link_triggers: false } });
    expect(reprioritised.accepted).toEqual(['automation_flows', 'alert_rules']);
    expect(reprioritised.audit.find((a) => a.refId === 'link_triggers')?.reason).toBe('disabled');
  });
  it('dispatch plan is resolveEngineConflicts wired to the daily runtime (item 29 acceptance)', () => {
    // Canonical plan: all four engines, priority order, nothing suppressed.
    const plan = engineDispatchPlan();
    expect(plan.order).toEqual(['link_triggers', 'derive_rules', 'automation_flows', 'alert_rules']);
    expect(plan.suppressed).toEqual([]);
    expect(plan.audit).toHaveLength(4);
    // A settings-disabled engine leaves the executed order and is audited.
    const off = engineDispatchPlan({ enabled: { automation_flows: false } });
    expect(off.order).toEqual(['link_triggers', 'derive_rules', 'alert_rules']);
    expect(off.suppressed).toEqual(['automation_flows']);
    expect(off.audit.find((a) => a.engine === 'automation_flows'))
      .toMatchObject({ decision: 'suppressed', reason: 'disabled' });
    // A settings reprioritisation reorders execution, suppresses nobody.
    const moved = engineDispatchPlan({ priority: { alert_rules: 1 } });
    expect(moved.order).toEqual(['alert_rules', 'link_triggers', 'derive_rules', 'automation_flows']);
    expect(moved.suppressed).toEqual([]);
    // Tower settings JSON parses defensively; garbage falls back canonical.
    expect(parseEngineConflictSettings({ engines: { alert_rules: { enabled: false, priority: 5 }, bogus: { enabled: false } } }))
      .toEqual({ enabled: { alert_rules: false }, priority: { alert_rules: 5 } });
    expect(parseEngineConflictSettings(null)).toEqual({});
    // Tower master switch off suppresses every engine at dispatch.
    const towerOff = engineDispatchPlan(parseEngineConflictSettings({ enabled: false, engines: {} }));
    expect(towerOff.order).toEqual([]);
    expect(towerOff.suppressed).toEqual(['link_triggers', 'derive_rules', 'automation_flows', 'alert_rules']);
    expect(towerOff.audit.every((a) => a.decision === 'suppressed' && a.reason === 'disabled')).toBe(true);
    expect(parseEngineConflictSettings({ engines: { link_triggers: { priority: 'high' } } }))
      .toEqual({ enabled: {}, priority: {} });
    // The runtime door really calls the resolver plan under live settings:
    // jobs.service reads automation_tower_cfg and executes plan.order only.
    const jobs = readFileSync(join(__dirname, '../src/jobs/jobs.service.ts'), 'utf8');
    expect(jobs).toContain('engineDispatchPlan(parseEngineConflictSettings(');
    expect(jobs).toContain('automation_tower_cfg()');
    expect(jobs).toContain('for (const engine of plan.order)');
    expect(jobs).toContain('engine dispatch suppressed by settings');
  });

});
