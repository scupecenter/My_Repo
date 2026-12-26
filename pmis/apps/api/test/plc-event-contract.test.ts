import { randomBytes, randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  buildPlcCompensation,
  buildPlcTransitionEvent,
  simulatePlcTransitionEvent,
} from '../src/pmo-path/plc-event-contract';
import { beginAs, restoreAutomationOrchestrationOff, startApp, superDb } from './helpers';
import { type Actor, plainAdmin } from './wf-helpers';

/**
 * PLC-079/080/082/083/086/101: one confirmed Project Life Cycle transition
 * event, emitted after the transition save through the existing
 * automation_emit_event intake (merged #3471). Redelivery is a duplicate
 * (one decision, one notification, one audit row), a failing consumer leaves
 * the outbox pending without reverting the transition or losing the
 * decision, simulation writes nothing, and compensation is a new authorised
 * decision that never deletes the original.
 */
const PREFIX = `plc${randomBytes(3).toString('hex')}`;
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
});
beforeEach(async () => {
  await db.query('SELECT pg_advisory_lock(7704297)');
});
afterEach(async () => {
  // Restore OFF before releasing the lock, even when the test failed above
  // its own restore: a leaked ON queues every parallel suite's core writes.
  try {
    await restoreAutomationOrchestrationOff(db);
  } finally {
    await db.query('SELECT pg_advisory_unlock(7704297)');
  }
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const PATH = '/settings/automation-flows';
const OFF = {
  enabled: false, assign: false, transition: false, create: false, fill: false,
  comment: false, escalate: false, email: false, webhook: false, event_intake: false, outbox: false,
  outbox_max_attempts: 5, outbox_retry_minutes: 15, outbox_batch: 100, reason: 'Restore orchestration OFF',
};
const ON = {
  enabled: true, assign: false, transition: false, create: false, fill: false,
  comment: false, escalate: false, email: false, webhook: false, event_intake: true, outbox: true,
  outbox_max_attempts: 3, outbox_retry_minutes: 5, outbox_batch: 50, reason: 'Enable PLC event intake proof',
};

function transition(overrides: Record<string, unknown> = {}) {
  return buildPlcTransitionEvent({
    projectId: randomUUID(),
    lifecycleVersion: 3,
    decisionId: randomUUID(),
    fromStage: 'planning',
    toStage: 'design_readiness',
    actorId: admin.user.id,
    reason: 'Low-risk stage transition after readiness evidence',
    occurredAt: new Date().toISOString(),
    recipientIds: [admin.user.id],
    ...overrides,
  } as Parameters<typeof buildPlcTransitionEvent>[0]);
}

describe('plc event contract (unit)', () => {
  it('builds one deterministic occurrence key from project, version and decision', () => {
    const projectId = randomUUID();
    const decisionId = randomUUID();
    const a = transition({ projectId, decisionId });
    const b = transition({ projectId, decisionId, occurredAt: new Date(Date.now() + 60_000).toISOString() });
    expect(a.occurrenceKey).toBe(`plc:${projectId}:v3:${decisionId}:stage_transitioned`);
    // A redelivery of the same saved transition carries the same key.
    expect(b.occurrenceKey).toBe(a.occurrenceKey);
    expect(a.subject).toMatchObject({
      project_id: projectId, lifecycle_version: 3, decision_id: decisionId,
      from_stage: 'planning', to_stage: 'design_readiness', occurrence_key: a.occurrenceKey,
    });
  });

  it('refuses gate approval, activation, commitment and safety on the low-risk event', () => {
    for (const kind of ['gate_approval', 'activation', 'commitment', 'safety']) {
      expect(() => transition({ kind })).toThrow(/refused/);
    }
    expect(() => transition({ toStage: 'planning' })).toThrow(/different stages/);
    expect(() => transition({ recipientIds: [] })).toThrow(/explicit recipient/);
  });

  it('simulation is a dry run: matched flows and one notification per recipient, nothing written', () => {
    const event = transition();
    const sim = simulatePlcTransitionEvent(event, [
      { code: 'a', enabled: true, trigger: { kind: 'engine_event', source: 'pmo', event: 'plc_stage_transitioned' }, actions: [{ type: 'notify' }] },
      { code: 'b', enabled: false, trigger: { kind: 'engine_event', source: 'pmo', event: 'plc_stage_transitioned' }, actions: [{ type: 'notify' }] },
      { code: 'c', enabled: true, trigger: { kind: 'pmo_event', event: 'gate_decided' }, actions: [{ type: 'notify' }] },
    ]);
    expect(sim.dryRun).toBe(true);
    expect(sim.matchedFlows.map((f) => f.code)).toEqual(['a']);
    expect(sim.notificationRecipients).toEqual([admin.user.id]);
  });

  it('compensation is a new authorised decision and never deletes the original', () => {
    const original = randomUUID();
    const compensation = buildPlcCompensation({
      originalDecisionId: original,
      compensationDecisionId: randomUUID(),
      authorisedBy: admin.user.id,
      reason: 'Authorised compensation after consumer failure',
    });
    expect(compensation).toMatchObject({ original_decision_id: original, deletes_original: false });
    expect(() => buildPlcCompensation({
      originalDecisionId: original, compensationDecisionId: original,
      authorisedBy: admin.user.id, reason: 'rewrite',
    })).toThrow(/new decision/);
  });
});

describe('plc event contract (intake proof)', () => {
  it('one saved transition: one decision, one notification, one audit row; redelivery duplicates nothing', async () => {
    const made = await admin.api.call('post', PATH, {
      code: `${PREFIX}-stage`, name_en: 'PLC stage transitioned', name_ar: 'انتقال مرحلة المشروع',
      trigger: { kind: 'engine_event', source: 'pmo', event: 'plc_stage_transitioned' }, conditions: null,
      actions: [{
        type: 'notify', audience: { type: 'explicit' },
        title_en: `${PREFIX} stage moved`, title_ar: 'انتقلت المرحلة',
        body_en: 'Project {{project}} moved stage.', body_ar: 'انتقل المشروع إلى مرحلة جديدة.',
        link: '/pmo',
      }],
      enabled: true, reason: 'PLC event contract proof',
    });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const event = transition();
    try {
      expect((await admin.api.call('put', `${PATH}/orchestration-settings`, ON)).status).toBe(200);
      const emit = async () => {
        await db.query('BEGIN');
        try {
          await beginAs(db, admin.user.id, {});
          const r = await db.query('SELECT automation_emit_event($1, $2, $3::jsonb, $4) AS j',
            [event.source, event.event, JSON.stringify(event.subject), event.occurrenceKey]);
          await db.query('COMMIT');
          return r.rows[0].j;
        } catch (e) { await db.query('ROLLBACK'); throw e; }
      };
      const first = await emit();
      const second = await emit();
      expect(first.status).toBe('queued');
      // The drain is global: a parallel suite's queued event may ride the same
      // batch, so the count is at least this event; its own row is exact below.
      expect(first.outbox.done).toBeGreaterThanOrEqual(1);
      expect(second.status).toBe('duplicate');

      const notes = await db.query(
        `SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND title = $2`,
        [admin.user.id, `${PREFIX} stage moved`]);
      expect(notes.rows[0].n).toBe(1);
      const audit = await db.query(
        `SELECT count(*)::int AS n FROM audit_log WHERE action = 'automation_event_emit' AND after ->> 'target' = $1`,
        [String(event.subject.decision_id)]);
      expect(audit.rows[0].n).toBe(1);
      const outbox = await db.query(
        'SELECT status, attempts FROM automation_event_outbox WHERE dedupe_key = $1', [event.occurrenceKey]);
      expect(outbox.rows).toHaveLength(1);
      expect(outbox.rows[0]).toMatchObject({ status: 'done', attempts: 1 });
    } finally {
      await db.query('UPDATE automation_flows SET enabled = false WHERE code = $1', [`${PREFIX}-stage`]);
      await admin.api.call('put', `${PATH}/orchestration-settings`, OFF);
    }
  });

  it('consumer failure leaves the transition and decision intact, then one drain delivers once', async () => {
    // A consumer that fails on every delivery (notify action with no title),
    // inserted directly so validation cannot save it from itself.
    const flow = await db.query(
      `INSERT INTO automation_flows (code, name_en, name_ar, trigger, conditions, actions, enabled, created_by, updated_by)
       VALUES ($1, 'PLC consumer probe', 'مسبار مستهلك', $2::jsonb, NULL, $3::jsonb, true, $4, $4) RETURNING id`,
      [`${PREFIX}-probe`,
       JSON.stringify({ kind: 'engine_event', source: 'pmo', event: 'plc_consumer_probe' }),
       JSON.stringify([{ type: 'notify', audience: { type: 'explicit' } }]),
       admin.user.id]);
    const flowId = flow.rows[0].id as string;
    const decisionId = randomUUID();
    const dedupe = `${PREFIX}-probe-${decisionId}`;
    await db.query('CREATE TEMP TABLE IF NOT EXISTS plc_probe_transition (decision_id uuid PRIMARY KEY)');
    try {
      expect((await admin.api.call('put', `${PATH}/orchestration-settings`, ON)).status).toBe(200);
      // The transition save and the event enqueue share one transaction.
      await db.query('BEGIN');
      try {
        await beginAs(db, admin.user.id, {});
        await db.query('INSERT INTO plc_probe_transition (decision_id) VALUES ($1)', [decisionId]);
        await db.query('SELECT automation_emit_event($1, $2, $3::jsonb, $4) AS j',
          ['pmo', 'plc_consumer_probe',
           JSON.stringify({ decision_id: decisionId, project_id: randomUUID(), recipient_ids: [admin.user.id], occurrence_key: dedupe }),
           dedupe]);
        await db.query('COMMIT');
      } catch (e) { await db.query('ROLLBACK'); throw e; }

      // Consumer failed: outbox pending with backoff, transition not reverted,
      // decision not lost, no notification yet.
      const pending = await db.query(
        'SELECT status, attempts, last_error FROM automation_event_outbox WHERE dedupe_key = $1', [dedupe]);
      expect(pending.rows).toHaveLength(1);
      expect(pending.rows[0].status).toBe('pending');
      expect(pending.rows[0].attempts).toBe(1);
      expect(pending.rows[0].last_error).toBeTruthy();
      const kept = await db.query('SELECT count(*)::int AS n FROM plc_probe_transition WHERE decision_id = $1', [decisionId]);
      expect(kept.rows[0].n).toBe(1);

      // Fix the consumer, make the row due, drain once: exactly one delivery.
      await db.query('UPDATE automation_flows SET actions = $2::jsonb WHERE id = $1',
        [flowId, JSON.stringify([{
          type: 'notify', audience: { type: 'explicit' },
          title_en: `${PREFIX} probe delivered`, title_ar: 'تم التسليم',
          body_en: 'Consumer recovered.', body_ar: 'تعافى المستهلك.', link: '/pmo',
        }])]);
      await db.query('UPDATE automation_event_outbox SET available_at = now() WHERE dedupe_key = $1', [dedupe]);
      await db.query('BEGIN');
      try {
        await beginAs(db, admin.user.id, {});
        await db.query('SELECT automation_outbox_drain() AS j');
        await db.query('COMMIT');
      } catch (e) { await db.query('ROLLBACK'); throw e; }
      const done = await db.query(
        'SELECT status FROM automation_event_outbox WHERE dedupe_key = $1', [dedupe]);
      expect(done.rows[0].status).toBe('done');
      const notes = await db.query(
        'SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND title = $2',
        [admin.user.id, `${PREFIX} probe delivered`]);
      expect(notes.rows[0].n).toBe(1);
      const stillKept = await db.query('SELECT count(*)::int AS n FROM plc_probe_transition WHERE decision_id = $1', [decisionId]);
      expect(stillKept.rows[0].n).toBe(1);
    } finally {
      await db.query('UPDATE automation_flows SET enabled = false WHERE id = $1', [flowId]);
      await admin.api.call('put', `${PATH}/orchestration-settings`, OFF);
    }
  });
});
