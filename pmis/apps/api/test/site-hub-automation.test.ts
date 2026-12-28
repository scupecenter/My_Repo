import { randomBytes, randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  buildSiteHubSourceEvent,
  siteHubActionEmitsEvent,
  siteHubEmitFailureDecision,
  siteHubGenerationDecision,
  siteHubLineGuardDecision,
  siteHubPlanGuardDecision,
  siteHubRetryDecision,
  siteHubSourceIdentityDecision,
} from '../src/pmo-path/site-hub-automation.rules';
import { beginAs, releaseUiFeaturesLock, restoreAutomationOrchestrationOff, startApp, superDb, uiFeaturesLock } from './helpers';
import { type Actor, plainAdmin } from './wf-helpers';

/**
 * Site Hub automation generation guard (Master decision 450, item 9662,
 * slice 3; carrier #1156; migration 12415). Existing engines only: PLC in
 * pmo-path, WBS/Sequence in pmo-wbs, automation-flows +
 * automation_emit_event + fire log/outbox, launch waves register.
 * No generation while automation/flow disabled or before activation +
 * site/wave joined to plan + gate (plan INSERT/UPDATE/DELETE and line
 * INSERT/UPDATE/DELETE guarded, the applied record frozen, a concurrent
 * disable serialized against generation), no closed/cancelled package,
 * no site moved without approval, list open/rename/reorder emits no
 * event, one source write = one deduped event under an event-type-free
 * key built from an immutable identity (no caller-supplied event type),
 * disabled prevents, an emit or consumer failure -- source or settings,
 * outbox on or off -- is recorded in the outbox for one retry and never
 * swallowed, failure is in the run log, retry duplicates nothing.
 */
const PREFIX = `sh${randomBytes(3).toString('hex')}`;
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

const FLOWS = '/settings/automation-flows';
const OFF = {
  enabled: false, assign: false, transition: false, create: false, fill: false,
  comment: false, escalate: false, email: false, webhook: false, event_intake: false, outbox: false,
  outbox_max_attempts: 5, outbox_retry_minutes: 15, outbox_batch: 100, reason: 'Restore orchestration OFF',
};
const ON = {
  enabled: true, assign: false, transition: false, create: false, fill: false,
  comment: false, escalate: false, email: false, webhook: false, event_intake: true, outbox: true,
  outbox_max_attempts: 3, outbox_retry_minutes: 5, outbox_batch: 50, reason: 'Enable Site Hub automation proof',
};
const ON_NO_OUTBOX = { ...ON, outbox: false, reason: 'Enable Site Hub automation proof, outbox off' };
const READY = {
  automationEnabled: true, flowEnabled: true, projectActivated: true,
  siteOrWaveJoinedToPlan: true, gatePassed: true,
  packageClosedOrCancelled: false, siteMoved: false, siteMoveApproved: false,
};

async function registerKey(): Promise<string> {
  const r = await db.query(
    'SELECT register_key FROM register_definitions WHERE is_active ORDER BY register_key LIMIT 1');
  expect(r.rows).toHaveLength(1);
  return r.rows[0].register_key as string;
}

async function insertRecord(key: string): Promise<{ id: string; entity_id: string }> {
  const r = await db.query(
    `INSERT INTO register_records (entity_id, register_key, is_global, state, data, created_by)
     VALUES ($1, $2, true, 'entry', '{}'::jsonb, $3) RETURNING id, entity_id`,
    [randomUUID(), key, admin.user.id]);
  return r.rows[0];
}

/**
 * Cleanup of an applied plan goes through the one door the guard leaves
 * open: a running data reset, marked by data_reset_marker holding the
 * deleting transaction (exactly what data_reset_core inserts). A plain
 * DELETE of an applied plan is refused, as the guard test proves.
 */
async function deletePlanAsReset(id: string): Promise<void> {
  await db.query('BEGIN');
  try {
    await db.query(
      'INSERT INTO data_reset_marker (txid) VALUES (txid_current()) ON CONFLICT DO NOTHING');
    await db.query('DELETE FROM rollout_plans WHERE id = $1', [id]);
    await db.query('DELETE FROM data_reset_marker WHERE txid = txid_current()');
    await db.query('COMMIT');
  } catch (e) { await db.query('ROLLBACK'); throw e; }
}

describe('site hub automation guard (unit)', () => {
  it('list open/rename/reorder emits no event; source write and generation do', () => {
    for (const a of ['open_list', 'rename_list', 'reorder_list'] as const) {
      expect(siteHubActionEmitsEvent(a)).toBe(false);
    }
    expect(siteHubActionEmitsEvent('source_write')).toBe(true);
    expect(siteHubActionEmitsEvent('generation')).toBe(true);
  });

  it('no generation before activation + joined site/wave + gate, in fixed blocker order', () => {
    const d = siteHubGenerationDecision({
      ...READY, automationEnabled: false, flowEnabled: false,
      projectActivated: false, siteOrWaveJoinedToPlan: false, gatePassed: false,
    });
    expect(d.allowed).toBe(false);
    expect(d.blockers).toEqual([
      'automation_disabled', 'flow_disabled', 'project_not_activated',
      'site_not_joined_to_plan', 'gate_not_passed',
    ]);
    expect(siteHubGenerationDecision(READY)).toMatchObject({ allowed: true, blockers: [] });
  });

  it('closed/cancelled package and unapproved moved site block; approved move passes', () => {
    expect(siteHubGenerationDecision({ ...READY, packageClosedOrCancelled: true }).blockers)
      .toEqual(['package_closed_or_cancelled']);
    expect(siteHubGenerationDecision({ ...READY, siteMoved: true }).blockers)
      .toEqual(['site_moved_without_approval']);
    expect(siteHubGenerationDecision({ ...READY, siteMoved: true, siteMoveApproved: true }).allowed)
      .toBe(true);
  });

  it('one source write builds one deterministic dedupe key; list actions are refused', () => {
    const base = {
      action: 'source_write' as const, recordId: randomUUID(), entityId: randomUUID(),
      registerKey: 'dismantle', versionNo: 1, version: 2,
      actorId: admin.user.id,
    };
    const a = buildSiteHubSourceEvent(base);
    const b = buildSiteHubSourceEvent(base);
    // Gap 2: the key names the saved write only -- no event type in it,
    // and no event type is accepted from a caller, so the same write
    // cannot be issued as both 'created' and 'updated'.
    expect(a.occurrenceKey).toBe(`register:${base.entityId}:v1:2`);
    expect(b.occurrenceKey).toBe(a.occurrenceKey);
    expect(a.event).toBe('updated');
    expect(buildSiteHubSourceEvent({ ...base, version: 1 }).event).toBe('created');
    expect(buildSiteHubSourceEvent({ ...base, version: 1 }).occurrenceKey)
      .toBe(`register:${base.entityId}:v1:1`);
    expect(a.subject).toMatchObject({ occurrence_key: a.occurrenceKey, register_key: 'dismantle' });
    expect(() => buildSiteHubSourceEvent({ ...base, action: 'rename_list' }))
      .toThrow(/emits no event/);
  });

  it('retry: fired duplicates nothing, failed retries from the run log, new applies once', () => {
    const key = 'register:x:v1:1';
    expect(siteHubRetryDecision({ occurrenceKey: key, firedOccurrenceKeys: [key], failedOccurrenceKeys: [] }).decision)
      .toBe('duplicate_noop');
    expect(siteHubRetryDecision({ occurrenceKey: key, firedOccurrenceKeys: [], failedOccurrenceKeys: [key] }).decision)
      .toBe('retry_from_run_log');
    expect(siteHubRetryDecision({ occurrenceKey: key, firedOccurrenceKeys: [], failedOccurrenceKeys: [] }).decision)
      .toBe('apply_once');
  });

  it('plan guard covers INSERT/UPDATE/DELETE; disabled automation blocks the effect', () => {
    // Gap 1 + 4: reaching 'applied' with the automation disabled is
    // refused on INSERT and on UPDATE, and re-pointing an applied plan
    // is judged again; in-place metadata is not.
    expect(siteHubPlanGuardDecision({
      op: 'insert', newStatus: 'applied', blockers: ['automation_disabled'],
    })).toEqual({ allowed: false, reason: 'generation_blocked' });
    expect(siteHubPlanGuardDecision({
      op: 'update', oldStatus: 'approved', newStatus: 'applied',
      blockers: ['automation_disabled', 'flow_disabled'],
    }).allowed).toBe(false);
    expect(siteHubPlanGuardDecision({
      op: 'update', oldStatus: 'approved', newStatus: 'applied', blockers: [],
    }).allowed).toBe(true);
    expect(siteHubPlanGuardDecision({
      op: 'update', oldStatus: 'applied', newStatus: 'applied',
      identityChanged: true, blockers: ['automation_disabled'],
    }).allowed).toBe(false);
    expect(siteHubPlanGuardDecision({
      op: 'update', oldStatus: 'applied', newStatus: 'applied',
      blockers: ['automation_disabled'],
    }).allowed).toBe(true);
    // The applied record cannot be un-applied or deleted; supersede is
    // the one exit, superseded is terminal, reset is the one delete.
    expect(siteHubPlanGuardDecision({
      op: 'update', oldStatus: 'applied', newStatus: 'approved',
    }).allowed).toBe(false);
    expect(siteHubPlanGuardDecision({
      op: 'update', oldStatus: 'applied', newStatus: 'superseded',
    }).allowed).toBe(true);
    expect(siteHubPlanGuardDecision({
      op: 'update', oldStatus: 'superseded', newStatus: 'applied', blockers: [],
    }).allowed).toBe(false);
    expect(siteHubPlanGuardDecision({ op: 'delete', oldStatus: 'applied' }).allowed).toBe(false);
    expect(siteHubPlanGuardDecision({ op: 'delete', oldStatus: 'superseded' }).allowed).toBe(false);
    expect(siteHubPlanGuardDecision({
      op: 'delete', oldStatus: 'applied', dataReset: true,
    }).allowed).toBe(true);
    expect(siteHubPlanGuardDecision({ op: 'delete', oldStatus: 'approved' }).allowed).toBe(true);
  });

  it('line guard freezes applied/superseded lines on INSERT/UPDATE/DELETE', () => {
    for (const op of ['insert', 'update', 'delete'] as const) {
      expect(siteHubLineGuardDecision({ op, newPlanStatus: 'applied' }).allowed).toBe(false);
      expect(siteHubLineGuardDecision({ op, oldPlanStatus: 'superseded' }).allowed).toBe(false);
      expect(siteHubLineGuardDecision({ op, newPlanStatus: 'approved' }).allowed).toBe(true);
      expect(siteHubLineGuardDecision({
        op, newPlanStatus: 'applied', dataReset: true,
      }).allowed).toBe(true);
    }
  });

  it('source identity is immutable, so no second dedupe key can be forged', () => {
    const kept = {
      entityChanged: false, registerChanged: false,
      versionNoChanged: false, versionDecreased: false,
    };
    expect(siteHubSourceIdentityDecision(kept).allowed).toBe(true);
    for (const k of Object.keys(kept) as (keyof typeof kept)[]) {
      expect(siteHubSourceIdentityDecision({ ...kept, [k]: true }).allowed).toBe(false);
    }
  });

  it('consumer errors returned with the outbox off are recorded, never dropped', () => {
    // Gap 3: synchronous dispatch returns top-level errors with no
    // outbox row behind them; the trigger records exactly those. With
    // the outbox on the intake row carries the failure and the result
    // has no top-level errors to record again.
    const failed = siteHubEmitFailureDecision({
      status: 'ok', errors: [{ flow: 'x', error: 'boom' }],
    });
    expect(failed.recordFailure).toBe(true);
    expect(failed.error).toContain('boom');
    expect(siteHubEmitFailureDecision({ status: 'queued', outbox: { retry: 1 } }))
      .toEqual({ recordFailure: false, error: null });
    expect(siteHubEmitFailureDecision({ status: 'ok', errors: [] }).recordFailure).toBe(false);
    expect(siteHubEmitFailureDecision({ status: 'off' }).recordFailure).toBe(false);
  });
});

describe('site hub automation guard (doors and database)', () => {
  it('plan door decides facts and reports list actions as event-free', async () => {
    const blocked = await admin.api.call('post', '/pmo/plc/site-hub/automation/plan', {
      action: 'generation', ...READY, gatePassed: false,
    });
    expect(blocked.status, JSON.stringify(blocked.body)).toBe(200);
    expect(blocked.body).toMatchObject({ allowed: false, blockers: ['gate_not_passed'], emits_event: true });
    const renamed = await admin.api.call('post', '/pmo/plc/site-hub/automation/plan', {
      action: 'rename_list', ...READY,
    });
    expect(renamed.body).toMatchObject({ emits_event: false });
    const noEvent = await admin.api.call('post', '/pmo/plc/site-hub/automation/source-event', {
      action: 'reorder_list',
    });
    expect(noEvent.status, JSON.stringify(noEvent.body)).toBe(200);
    expect(noEvent.body).toMatchObject({ emitted: false, reason: 'list_presentation_only' });
  });

  it('database guard refuses applied while blockers stand, then allows the retry', async () => {
    // Gap 1: disabled automation/flow are database blockers, not only
    // pure-rules facts. Silence every record_event flow for this proof
    // and restore exactly those afterwards.
    await admin.api.call('put', `${FLOWS}/orchestration-settings`, OFF);
    const silenced = await db.query(
      `UPDATE automation_flows SET enabled = false
        WHERE enabled AND trigger ->> 'kind' = 'record_event' RETURNING id`);
    const silencedIds = silenced.rows.map((r: { id: string }) => r.id);
    const project = await db.query(
      `INSERT INTO projects (code, name_en, status, created_by)
       VALUES ($1, 'Site Hub guard proof', 'draft', $2) RETURNING id`,
      [`${PREFIX}P`.toUpperCase().slice(0, 30), admin.user.id]);
    const projectId = project.rows[0].id as string;
    const plan = await db.query(
      `INSERT INTO rollout_plans (project_id, code, name_en, version_no, status, idempotency_key, created_by)
       VALUES ($1, $2, 'Site Hub guard plan', 1, 'approved', $3, $4) RETURNING id`,
      [projectId, `${PREFIX}-plan`, `${PREFIX}-guard-proof-key`, admin.user.id]);
    const planId = plan.rows[0].id as string;
    let guardFlowId: string | null = null;
    let directPlanId: string | null = null;
    try {
      await db.query(
        `INSERT INTO rollout_plan_lines (plan_id, line_no, site_code, activity_code, diff_action)
         VALUES ($1, 1, 'NO-SITE', 'ACT1', 'create')`, [planId]);
      const blockers = await db.query('SELECT site_hub_generation_blockers($1) AS j', [planId]);
      expect(blockers.rows[0].j.allowed).toBe(false);
      expect(blockers.rows[0].j.blockers).toEqual([
        'automation_disabled', 'flow_disabled', 'project_not_activated',
        'site_not_joined_to_plan', 'gate_not_passed',
      ]);
      // Gap 4: a direct INSERT already 'applied' meets the same guard.
      await expect(db.query(
        `INSERT INTO rollout_plans (project_id, code, name_en, version_no, status, idempotency_key, created_by)
         VALUES ($1, $2, 'Site Hub direct applied', 1, 'applied', $3, $4)`,
        [projectId, `${PREFIX}-direct`, `${PREFIX}-direct-key`, admin.user.id]))
        .rejects.toThrow(/invalid_transition|generation is blocked/);
      await expect(db.query(
        "UPDATE rollout_plans SET status = 'applied' WHERE id = $1", [planId]))
        .rejects.toThrow(/invalid_transition|generation is blocked/);
      const kept = await db.query('SELECT status FROM rollout_plans WHERE id = $1', [planId]);
      expect(kept.rows[0].status).toBe('approved');

      // Activation contract (12085): the general edit cannot activate, so
      // the fixture activates through the same flag the activation decision sets.
      await db.query(`SELECT set_config('app.project_activation', '1', false)`);
      await db.query("UPDATE projects SET status = 'active', is_active = true WHERE id = $1", [projectId]);
      await db.query(`SELECT set_config('app.project_activation', '', false)`);
      await db.query(
        `INSERT INTO pmo_stage_gate_decisions
           (gate_key, subject_kind, subject_id, round, decision, decided_by, note)
         VALUES ('plan', 'project', $1, 1, 'go', $2, 'Site Hub guard proof gate')`,
        [projectId, admin.user.id]);
      await db.query(
        "UPDATE rollout_plan_lines SET diff_action = 'skip_done' WHERE plan_id = $1", [planId]);
      // Everything else stands, but the automation is still disabled:
      // the database list and the plan door must both refuse.
      const stillOff = await db.query('SELECT site_hub_generation_blockers($1) AS j', [planId]);
      expect(stillOff.rows[0].j).toMatchObject({
        allowed: false, blockers: ['automation_disabled', 'flow_disabled'],
      });
      const doorOff = await admin.api.call('post', '/pmo/plc/site-hub/automation/plan', {
        action: 'generation', plan_id: planId,
      });
      expect(doorOff.status, JSON.stringify(doorOff.body)).toBe(200);
      expect(doorOff.body).toMatchObject({
        allowed: false, blockers: ['automation_disabled', 'flow_disabled'],
      });
      // Automation on, flow still disabled: only flow_disabled stands.
      expect((await admin.api.call('put', `${FLOWS}/orchestration-settings`, ON)).status).toBe(200);
      const flowOff = await db.query('SELECT site_hub_generation_blockers($1) AS j', [planId]);
      expect(flowOff.rows[0].j).toMatchObject({ allowed: false, blockers: ['flow_disabled'] });
      const doorFlowOff = await admin.api.call('post', '/pmo/plc/site-hub/automation/plan', {
        action: 'generation', plan_id: planId, automationEnabled: false,
      });
      expect(doorFlowOff.body).toMatchObject({
        allowed: false, blockers: ['automation_disabled', 'flow_disabled'],
      });
      const guardFlow = await db.query(
        `INSERT INTO automation_flows (code, name_en, name_ar, trigger, conditions, actions, enabled, created_by, updated_by)
         VALUES ($1, 'Site Hub guard flow', 'تدفق الحارس', $2::jsonb, NULL, $3::jsonb, true, $4, $4)
         RETURNING id`,
        [`${PREFIX}-guard`,
         JSON.stringify({ kind: 'record_event', register_key: await registerKey(), event: 'created' }),
         JSON.stringify([{
           type: 'notify', audience: { type: 'system_admin' },
           title_en: `${PREFIX} guard`, title_ar: 'حارس',
           body_en: 'Guard flow.', body_ar: 'تدفق الحارس.', link: '/sites?layout=hub',
         }]),
         admin.user.id]);
      guardFlowId = guardFlow.rows[0].id as string;
      const clear = await db.query('SELECT site_hub_generation_blockers($1) AS j', [planId]);
      expect(clear.rows[0].j).toMatchObject({ allowed: true, blockers: [] });
      const doorOn = await admin.api.call('post', '/pmo/plc/site-hub/automation/plan', {
        action: 'generation', plan_id: planId,
      });
      expect(doorOn.body).toMatchObject({ allowed: true, blockers: [] });
      // Gap 1, concurrent disable: a disable transaction holding the
      // orchestration row must not let generation commit underneath it.
      // The guard share-locks that row, so the applied transition waits
      // (here: times out) instead of checking blockers against the
      // pre-disable snapshot and committing after the disable lands.
      const other = await superDb();
      try {
        await other.query('BEGIN');
        await other.query(
          `UPDATE settings
              SET value = value || '{"enabled":false,"event_intake":false}'::jsonb
            WHERE key = 'automation.orchestration'`);
        await db.query("SET lock_timeout = '700ms'");
        try {
          await expect(db.query(
            "UPDATE rollout_plans SET status = 'applied' WHERE id = $1", [planId]))
            .rejects.toThrow(/lock timeout|canceling statement/);
        } finally {
          await db.query("SET lock_timeout = '0'");
        }
        await other.query('ROLLBACK');
      } finally {
        await other.end().catch(() => undefined);
      }
      // Gap 4, positive side: with every blocker clear a direct
      // 'applied' insert (no lines yet) passes the same guard.
      const direct = await db.query(
        `INSERT INTO rollout_plans (project_id, code, name_en, version_no, status, idempotency_key, created_by)
         VALUES ($1, $2, 'Site Hub direct applied', 1, 'applied', $3, $4) RETURNING id`,
        [projectId, `${PREFIX}-direct`, `${PREFIX}-direct-key`, admin.user.id]);
      directPlanId = direct.rows[0].id as string;
      await db.query("UPDATE rollout_plans SET status = 'applied' WHERE id = $1", [planId]);
      const done = await db.query('SELECT status FROM rollout_plans WHERE id = $1', [planId]);
      expect(done.rows[0].status).toBe('applied');
      // Gap 4: the applied plan and its lines are the frozen generation
      // record -- line INSERT/UPDATE/DELETE, un-applying and deleting
      // the plan all refuse outside a data reset.
      await expect(db.query(
        `INSERT INTO rollout_plan_lines (plan_id, line_no, site_code, activity_code, diff_action)
         VALUES ($1, 2, 'NO-SITE', 'ACT2', 'create')`, [planId]))
        .rejects.toThrow(/invalid_transition|frozen/);
      await expect(db.query(
        "UPDATE rollout_plan_lines SET diff_action = 'create' WHERE plan_id = $1", [planId]))
        .rejects.toThrow(/invalid_transition|frozen/);
      await expect(db.query(
        'DELETE FROM rollout_plan_lines WHERE plan_id = $1', [planId]))
        .rejects.toThrow(/invalid_transition|frozen/);
      await expect(db.query(
        "UPDATE rollout_plans SET status = 'approved' WHERE id = $1", [planId]))
        .rejects.toThrow(/invalid_transition|un-applied/);
      await expect(db.query('DELETE FROM rollout_plans WHERE id = $1', [planId]))
        .rejects.toThrow(/invalid_transition|never deleted/);
      // Re-pointing the applied plan at another project is a new
      // generation claim: with the automation disabled it is refused
      // even though the status itself does not change.
      await admin.api.call('put', `${FLOWS}/orchestration-settings`, OFF);
      const otherProject = await db.query(
        `INSERT INTO projects (code, name_en, status, created_by)
         VALUES ($1, 'Site Hub guard other project', 'draft', $2) RETURNING id`,
        [`${PREFIX}Q`.toUpperCase().slice(0, 30), admin.user.id]);
      try {
        await expect(db.query(
          'UPDATE rollout_plans SET project_id = $2 WHERE id = $1',
          [planId, otherProject.rows[0].id]))
          .rejects.toThrow(/invalid_transition|generation is blocked/);
      } finally {
        await db.query('DELETE FROM projects WHERE id = $1', [otherProject.rows[0].id]);
      }
    } finally {
      if (directPlanId) await deletePlanAsReset(directPlanId);
      await deletePlanAsReset(planId);
      if (guardFlowId) {
        await db.query('UPDATE automation_flows SET enabled = false WHERE id = $1', [guardFlowId]);
      }
      if (silencedIds.length) {
        await db.query('UPDATE automation_flows SET enabled = true WHERE id = ANY($1::uuid[])',
          [silencedIds]);
      }
      await admin.api.call('put', `${FLOWS}/orchestration-settings`, OFF);
      // Gate decisions are append-only (9795): the recorded decision stays
      // as audit history for the random-prefix fixture project, which goes.
      await db.query('DELETE FROM projects WHERE id = $1', [projectId]);
    }
  });

  it('one source write, one event; repeat duplicates nothing; disabled prevents', async () => {
    const key = await registerKey();
    await admin.api.call('put', `${FLOWS}/orchestration-settings`, OFF);
    const rec = await insertRecord(key);
    const made = await admin.api.call('post', FLOWS, {
      code: `${PREFIX}-src`, name_en: 'Site Hub source write', name_ar: 'كتابة مصدر',
      trigger: { kind: 'record_event', register_key: key, event: 'created' }, conditions: null,
      actions: [{
        type: 'notify', audience: { type: 'system_admin' },
        title_en: `${PREFIX} source created`, title_ar: 'أُنشئ المصدر',
        body_en: 'A Site Hub source record was created.', body_ar: 'أُنشئ سجل مصدر.',
        link: '/sites?layout=hub',
      }],
      enabled: true, reason: 'Site Hub source event proof',
    });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    try {
      expect((await admin.api.call('put', `${FLOWS}/orchestration-settings`, ON)).status).toBe(200);
      const first = await admin.api.call('post', '/pmo/plc/site-hub/automation/source-event', {
        action: 'source_write', record_id: rec.id,
      });
      expect(first.status, JSON.stringify(first.body)).toBe(200);
      expect(first.body.emitted).toBe(true);
      const second = await admin.api.call('post', '/pmo/plc/site-hub/automation/source-event', {
        action: 'source_write', record_id: rec.id,
      });
      expect(second.body.occurrence_key).toBe(first.body.occurrence_key);
      expect(first.body.event).toBe('created');
      // Gap 2: a caller-supplied event type is refused outright, so the
      // same saved write cannot be re-issued as 'updated'.
      const forged = await admin.api.call('post', '/pmo/plc/site-hub/automation/source-event', {
        action: 'source_write', record_id: rec.id, event: 'updated',
      });
      expect(forged.status, JSON.stringify(forged.body)).toBe(422);
      // the system_admin audience fans out one notification per admin: one event = exactly one per recipient, never two
      const notes = await db.query(
        'SELECT count(*)::int AS n, count(DISTINCT user_id)::int AS users FROM notifications WHERE title = $1',
        [`${PREFIX} source created`]);
      expect(notes.rows[0].n).toBe(notes.rows[0].users);
      expect(notes.rows[0].n).toBeGreaterThan(0);
      const outbox = await db.query(
        'SELECT status FROM automation_event_outbox WHERE dedupe_key = $1',
        [first.body.occurrence_key]);
      expect(outbox.rows).toHaveLength(1);
      expect(outbox.rows[0].status).toBe('done');
      // Gap 2 at the trigger: updating the same saved write (same
      // version counter) labels it 'updated' there, but the
      // event-type-free key collapses it onto the one event above.
      await db.query('BEGIN');
      try {
        await beginAs(db, admin.user.id, {});
        await db.query(
          `UPDATE register_records SET data = jsonb_build_object('probe', $2::text) WHERE id = $1`,
          [rec.id, PREFIX]);
        await db.query('COMMIT');
      } catch (e) { await db.query('ROLLBACK'); throw e; }
      const outboxAfter = await db.query(
        'SELECT status FROM automation_event_outbox WHERE dedupe_key = $1',
        [first.body.occurrence_key]);
      expect(outboxAfter.rows).toHaveLength(1);
      const notesAfter = await db.query(
        'SELECT count(*)::int AS n, count(DISTINCT user_id)::int AS users FROM notifications WHERE title = $1',
        [`${PREFIX} source created`]);
      expect(notesAfter.rows[0].n).toBe(notesAfter.rows[0].users);
      expect(notesAfter.rows[0].n).toBeGreaterThan(0);

      await admin.api.call('put', `${FLOWS}/orchestration-settings`, OFF);
      const rec2 = await insertRecord(key);
      const prevented = await admin.api.call('post', '/pmo/plc/site-hub/automation/source-event', {
        action: 'source_write', record_id: rec2.id,
      });
      expect(prevented.body).toMatchObject({ emitted: false });
      expect(prevented.body.emit.status).toBe('off');
      const stillOne = await db.query(
        'SELECT count(*)::int AS n, count(DISTINCT user_id)::int AS users FROM notifications WHERE title = $1',
        [`${PREFIX} source created`]);
      expect(stillOne.rows[0].n).toBe(stillOne.rows[0].users);
      expect(stillOne.rows[0].n).toBeGreaterThan(0);
      await db.query('DELETE FROM register_records WHERE id = $1', [rec2.id]);
    } finally {
      await db.query('UPDATE automation_flows SET enabled = false WHERE code = $1', [`${PREFIX}-src`]);
      await admin.api.call('put', `${FLOWS}/orchestration-settings`, OFF);
      await db.query('DELETE FROM register_records WHERE id = $1', [rec.id]);
    }
  });

  it('consumer failure stays in the run log/outbox; one retry delivers once', async () => {
    const key = await registerKey();
    await admin.api.call('put', `${FLOWS}/orchestration-settings`, OFF);
    const rec = await insertRecord(key);
    const flow = await db.query(
      `INSERT INTO automation_flows (code, name_en, name_ar, trigger, conditions, actions, enabled, created_by, updated_by)
       VALUES ($1, 'Site Hub failure probe', 'مسبار فشل', $2::jsonb, NULL, $3::jsonb, true, $4, $4)
       RETURNING id`,
      [`${PREFIX}-fail`,
       JSON.stringify({ kind: 'record_event', register_key: key, event: 'updated' }),
       JSON.stringify([{ type: 'notify', audience: { type: 'system_admin' } }]),
       admin.user.id]);
    const flowId = flow.rows[0].id as string;
    const occurrence = `register:${rec.entity_id}:v1:1`;
    try {
      expect((await admin.api.call('put', `${FLOWS}/orchestration-settings`, ON)).status).toBe(200);
      // The saved source write itself emits through the database trigger.
      await db.query('BEGIN');
      try {
        await beginAs(db, admin.user.id, {});
        await db.query(
          `UPDATE register_records SET data = jsonb_build_object('probe', $2::text) WHERE id = $1`,
          [rec.id, PREFIX]);
        await db.query('COMMIT');
      } catch (e) { await db.query('ROLLBACK'); throw e; }

      const pending = await db.query(
        'SELECT status, attempts, last_error FROM automation_event_outbox WHERE dedupe_key = $1',
        [occurrence]);
      expect(pending.rows).toHaveLength(1);
      expect(pending.rows[0].status).toBe('pending');
      expect(pending.rows[0].last_error).toBeTruthy();

      await db.query('UPDATE automation_flows SET actions = $2::jsonb WHERE id = $1',
        [flowId, JSON.stringify([{
          type: 'notify', audience: { type: 'system_admin' },
          title_en: `${PREFIX} source recovered`, title_ar: 'تم التسليم',
          body_en: 'Consumer recovered.', body_ar: 'تعافى المستهلك.',
          link: '/sites?layout=hub',
        }])]);
      await db.query(
        'UPDATE automation_event_outbox SET available_at = now() WHERE dedupe_key = $1',
        [occurrence]);
      await db.query('BEGIN');
      try {
        await beginAs(db, admin.user.id, {});
        await db.query('SELECT automation_outbox_drain() AS j');
        await db.query('COMMIT');
      } catch (e) { await db.query('ROLLBACK'); throw e; }

      const done = await db.query(
        'SELECT status FROM automation_event_outbox WHERE dedupe_key = $1', [occurrence]);
      expect(done.rows[0].status).toBe('done');
      const notes = await db.query(
        'SELECT count(*)::int AS n, count(DISTINCT user_id)::int AS users FROM notifications WHERE title = $1',
        [`${PREFIX} source recovered`]);
      expect(notes.rows[0].n).toBe(notes.rows[0].users);
      expect(notes.rows[0].n).toBeGreaterThan(0);
      const fires = await db.query(
        `SELECT count(*)::int AS n FROM automation_flow_fires
          WHERE rule_id = $1 AND period_key = $2`, [flowId, `event:${occurrence}`]);
      expect(fires.rows[0].n).toBe(1);
    } finally {
      await db.query('UPDATE automation_flows SET enabled = false WHERE id = $1', [flowId]);
      await admin.api.call('put', `${FLOWS}/orchestration-settings`, OFF);
      await db.query('DELETE FROM register_records WHERE id = $1', [rec.id]);
    }
  });

  it('emit failure before the outbox is recorded there for one retry, never lost', async () => {
    const key = await registerKey();
    await admin.api.call('put', `${FLOWS}/orchestration-settings`, OFF);
    const flow = await db.query(
      `INSERT INTO automation_flows (code, name_en, name_ar, trigger, conditions, actions, enabled, created_by, updated_by)
       VALUES ($1, 'Site Hub emit failure probe', 'مسبار إصدار', $2::jsonb, NULL, $3::jsonb, true, $4, $4)
       RETURNING id`,
      [`${PREFIX}-emitfail`,
       JSON.stringify({ kind: 'record_event', register_key: key, event: 'created' }),
       JSON.stringify([{
         type: 'notify', audience: { type: 'system_admin' },
         title_en: `${PREFIX} emit recovered`, title_ar: 'استُعيد الإصدار',
         body_en: 'Emit recovered.', body_ar: 'استُعيد الإصدار.', link: '/sites?layout=hub',
       }]),
       admin.user.id]);
    const flowId = flow.rows[0].id as string;
    const def = await db.query(
      `SELECT pg_get_functiondef(oid) AS def,
              pg_get_function_identity_arguments(oid) AS args
         FROM pg_proc
        WHERE proname = 'automation_emit_event'
          AND pronamespace = 'public'::regnamespace`);
    expect(def.rows).toHaveLength(1);
    let recId: string | null = null;
    let occurrence: string | undefined;
    try {
      expect((await admin.api.call('put', `${FLOWS}/orchestration-settings`, ON)).status).toBe(200);
      // Gap 3: make the one intake itself fail, before any outbox row.
      await db.query(
        `CREATE OR REPLACE FUNCTION public.automation_emit_event(${def.rows[0].args})
         RETURNS jsonb LANGUAGE plpgsql AS $$ BEGIN
           RAISE EXCEPTION 'site hub emit probe failure';
         END $$`);
      try {
        await db.query('BEGIN');
        try {
          await beginAs(db, admin.user.id, {});
          const ins = await db.query(
            `INSERT INTO register_records (entity_id, register_key, is_global, state, data, created_by)
             VALUES ($1, $2, true, 'entry', '{}'::jsonb, $3) RETURNING id, entity_id`,
            [randomUUID(), key, admin.user.id]);
          recId = ins.rows[0].id as string;
          occurrence = `register:${ins.rows[0].entity_id}:v1:1`;
          await db.query('COMMIT');
        } catch (e) { await db.query('ROLLBACK'); throw e; }
      } finally {
        await db.query(def.rows[0].def);
      }
      // The write stands and the failure is recorded, pending, under
      // the same dedupe key with its error -- not swallowed.
      const pending = await db.query(
        'SELECT status, last_error FROM automation_event_outbox WHERE dedupe_key = $1',
        [occurrence]);
      expect(pending.rows).toHaveLength(1);
      expect(pending.rows[0].status).toBe('pending');
      expect(pending.rows[0].last_error).toContain('site hub emit probe failure');
      // One drain retry delivers exactly once; a second drain is a no-op.
      for (let i = 0; i < 2; i += 1) {
        await db.query('BEGIN');
        try {
          await beginAs(db, admin.user.id, {});
          await db.query('SELECT automation_outbox_drain() AS j');
          await db.query('COMMIT');
        } catch (e) { await db.query('ROLLBACK'); throw e; }
      }
      const done = await db.query(
        'SELECT status FROM automation_event_outbox WHERE dedupe_key = $1', [occurrence]);
      expect(done.rows).toHaveLength(1);
      expect(done.rows[0].status).toBe('done');
      const notes = await db.query(
        'SELECT count(*)::int AS n, count(DISTINCT user_id)::int AS users FROM notifications WHERE title = $1',
        [`${PREFIX} emit recovered`]);
      expect(notes.rows[0].n).toBe(notes.rows[0].users);
      expect(notes.rows[0].n).toBeGreaterThan(0);
    } finally {
      await db.query(def.rows[0].def).catch(() => undefined);
      await db.query('UPDATE automation_flows SET enabled = false WHERE id = $1', [flowId]);
      await admin.api.call('put', `${FLOWS}/orchestration-settings`, OFF);
      if (recId) await db.query('DELETE FROM register_records WHERE id = $1', [recId]);
    }
  });

  it('source identity cannot be rewritten to forge a second dedupe key', async () => {
    const key = await registerKey();
    await admin.api.call('put', `${FLOWS}/orchestration-settings`, OFF);
    const rec = await insertRecord(key);
    try {
      // Gap 2: entity/version identity is what the dedupe key is built
      // from; rewriting it (or rewinding the write counter) would let
      // the same saved write fire again under a forged key.
      await expect(db.query(
        'UPDATE register_records SET entity_id = $2 WHERE id = $1', [rec.id, randomUUID()]))
        .rejects.toThrow(/invalid_transition|identity is immutable/);
      await expect(db.query(
        'UPDATE register_records SET version_no = 2 WHERE id = $1', [rec.id]))
        .rejects.toThrow(/invalid_transition|identity is immutable/);
      await db.query('UPDATE register_records SET version = version + 1 WHERE id = $1', [rec.id]);
      await expect(db.query(
        'UPDATE register_records SET version = 1 WHERE id = $1', [rec.id]))
        .rejects.toThrow(/invalid_transition|identity is immutable/);
    } finally {
      await db.query('DELETE FROM register_records WHERE id = $1', [rec.id]);
    }
  });

  it('consumer failure with the outbox off is recorded there, not swallowed', async () => {
    const key = await registerKey();
    await admin.api.call('put', `${FLOWS}/orchestration-settings`, OFF);
    const rec = await insertRecord(key);
    const flow = await db.query(
      `INSERT INTO automation_flows (code, name_en, name_ar, trigger, conditions, actions, enabled, created_by, updated_by)
       VALUES ($1, 'Site Hub outbox-off failure probe', 'مسبار فشل بلا صادر', $2::jsonb, NULL, $3::jsonb, true, $4, $4)
       RETURNING id`,
      [`${PREFIX}-nooutbox`,
       JSON.stringify({ kind: 'record_event', register_key: key, event: 'updated' }),
       JSON.stringify([{ type: 'notify', audience: { type: 'system_admin' } }]),
       admin.user.id]);
    const flowId = flow.rows[0].id as string;
    const occurrence = `register:${rec.entity_id}:v1:1`;
    try {
      // Gap 3: intake on, outbox off -- the emit dispatches
      // synchronously, the consumer fails, and the returned errors must
      // stand in the run log as a pending outbox row, not vanish.
      expect((await admin.api.call('put', `${FLOWS}/orchestration-settings`, ON_NO_OUTBOX)).status)
        .toBe(200);
      await db.query('BEGIN');
      try {
        await beginAs(db, admin.user.id, {});
        await db.query(
          `UPDATE register_records SET data = jsonb_build_object('probe', $2::text) WHERE id = $1`,
          [rec.id, PREFIX]);
        await db.query('COMMIT');
      } catch (e) { await db.query('ROLLBACK'); throw e; }
      const pending = await db.query(
        'SELECT status, last_error FROM automation_event_outbox WHERE dedupe_key = $1',
        [occurrence]);
      expect(pending.rows).toHaveLength(1);
      expect(pending.rows[0].status).toBe('pending');
      expect(pending.rows[0].last_error).toBeTruthy();

      await db.query('UPDATE automation_flows SET actions = $2::jsonb WHERE id = $1',
        [flowId, JSON.stringify([{
          type: 'notify', audience: { type: 'system_admin' },
          title_en: `${PREFIX} outbox-off recovered`, title_ar: 'تم التسليم',
          body_en: 'Consumer recovered.', body_ar: 'تعافى المستهلك.',
          link: '/sites?layout=hub',
        }])]);
      expect((await admin.api.call('put', `${FLOWS}/orchestration-settings`, ON)).status).toBe(200);
      await db.query(
        'UPDATE automation_event_outbox SET available_at = now() WHERE dedupe_key = $1',
        [occurrence]);
      await db.query('BEGIN');
      try {
        await beginAs(db, admin.user.id, {});
        await db.query('SELECT automation_outbox_drain() AS j');
        await db.query('COMMIT');
      } catch (e) { await db.query('ROLLBACK'); throw e; }
      const done = await db.query(
        'SELECT status FROM automation_event_outbox WHERE dedupe_key = $1', [occurrence]);
      expect(done.rows[0].status).toBe('done');
      const notes = await db.query(
        'SELECT count(*)::int AS n, count(DISTINCT user_id)::int AS users FROM notifications WHERE title = $1',
        [`${PREFIX} outbox-off recovered`]);
      expect(notes.rows[0].n).toBe(notes.rows[0].users);
      expect(notes.rows[0].n).toBeGreaterThan(0);
    } finally {
      await db.query('UPDATE automation_flows SET enabled = false WHERE id = $1', [flowId]);
      await admin.api.call('put', `${FLOWS}/orchestration-settings`, OFF);
      await db.query('DELETE FROM register_records WHERE id = $1', [rec.id]);
    }
  });

  it('settings emit failure is recorded in the outbox, never swallowed', async () => {
    const probeKey = `${PREFIX}.probe`;
    await admin.api.call('put', `${FLOWS}/orchestration-settings`, OFF);
    const def = await db.query(
      `SELECT pg_get_functiondef(oid) AS def
         FROM pg_proc
        WHERE proname = 'automation_settings_changed_emit'
          AND pronamespace = 'public'::regnamespace`);
    expect(def.rows).toHaveLength(1);
    try {
      expect((await admin.api.call('put', `${FLOWS}/orchestration-settings`, ON)).status).toBe(200);
      // Gap 3: make the settings emit door itself fail. The save must
      // stand with the failure recorded pending in the outbox under the
      // settings occurrence key -- not a warning and a lost event.
      await db.query(
        `CREATE OR REPLACE FUNCTION public.automation_settings_changed_emit(
           p_key text, p_before jsonb, p_after jsonb,
           p_occurrence text DEFAULT NULL, p_reason text DEFAULT NULL)
         RETURNS jsonb LANGUAGE plpgsql AS $$ BEGIN
           RAISE EXCEPTION 'site hub settings emit probe failure';
         END $$`);
      try {
        await db.query('BEGIN');
        try {
          await beginAs(db, admin.user.id, {});
          await db.query(
            `INSERT INTO settings (key, value, description, updated_at)
             VALUES ($1, '{"probe":1}'::jsonb, 'Site Hub settings emit probe', now())
             ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
            [probeKey]);
          await db.query('COMMIT');
        } catch (e) { await db.query('ROLLBACK'); throw e; }
      } finally {
        await db.query(def.rows[0].def);
      }
      const pending = await db.query(
        `SELECT status, last_error FROM automation_event_outbox
          WHERE source = 'settings' AND subject ->> 'setting_key' = $1`, [probeKey]);
      expect(pending.rows).toHaveLength(1);
      expect(pending.rows[0].status).toBe('pending');
      expect(pending.rows[0].last_error).toContain('site hub settings emit probe failure');
      await db.query('BEGIN');
      try {
        await beginAs(db, admin.user.id, {});
        await db.query('SELECT automation_outbox_drain() AS j');
        await db.query('COMMIT');
      } catch (e) { await db.query('ROLLBACK'); throw e; }
      const done = await db.query(
        `SELECT status FROM automation_event_outbox
          WHERE source = 'settings' AND subject ->> 'setting_key' = $1`, [probeKey]);
      // 12734: no settings flow listens to the probe key, so the drain
      // ends it 'no_listener' (recorded and replayable), never silently
      // 'done'; a listening flow would end it 'done'. Either is terminal.
      expect(['done', 'no_listener']).toContain(done.rows[0].status);
    } finally {
      await db.query(def.rows[0].def).catch(() => undefined);
      await admin.api.call('put', `${FLOWS}/orchestration-settings`, OFF);
      await db.query('DELETE FROM settings WHERE key = $1', [probeKey]);
    }
  });

  it('renaming/reordering the Site Hub list emits no settings event; other changes still do', async () => {
    // other suites write ui.features in parallel; hold the same lock they do, and
    // the stored row may not exist yet (the seed is served until first save)
    const uiLock = await uiFeaturesLock();
    try {
      await admin.api.call('put', `${FLOWS}/orchestration-settings`, OFF);
      const cur = await admin.api.call('get', '/settings/ui-features');
      expect(cur.status).toBe(200);
      const before = await db.query("SELECT value FROM settings WHERE key = 'ui.features'");
      const original = before.rows[0]?.value ?? null;
      const seed = original ?? { sections: cur.body.sections };
      expect(seed.sections).toBeTruthy();
      const withHub = (hub: Record<string, unknown>) => {
        const value = JSON.parse(JSON.stringify(seed));
        value.sections = { ...(value.sections ?? {}), site_hub: hub };
        return value;
      };
      const base = withHub({
        pinned: 0, scopes: ['cw', 'te'], default_scopes: [], hidden_cols: [],
        names: [
          { key: 'hub', en: 'Site Hub', ar: 'مركز المواقع' },
          { key: 'cw', en: 'CW', ar: 'الأعمال المدنية' },
        ],
      });
      const renamed = withHub({
        pinned: 0, scopes: ['te', 'cw'], default_scopes: [], hidden_cols: [],
        names: [
          { key: 'hub', en: 'Sites Centre', ar: 'مركز مواقعنا' },
          { key: 'cw', en: 'Civil', ar: 'مدني' },
        ],
      });
      const countEvents = async () => Number((await db.query(
        `SELECT count(*)::int AS n FROM automation_event_outbox
          WHERE source = 'settings' AND subject ->> 'setting_key' = 'ui.features'`)).rows[0].n);
      const writeAs = async (value: unknown) => {
        await db.query('BEGIN');
        try {
          await beginAs(db, admin.user.id, {});
          await db.query(
            `INSERT INTO settings (key, value, description, updated_at)
             VALUES ('ui.features', $1::jsonb, 'Site Hub list proof', now())
             ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
            [JSON.stringify(value)]);
          await db.query('COMMIT');
        } catch (e) { await db.query('ROLLBACK'); throw e; }
      };
      try {
        await writeAs(base);
        expect((await admin.api.call('put', `${FLOWS}/orchestration-settings`, ON)).status).toBe(200);
        const n0 = await countEvents();
        await writeAs(renamed);
        expect(await countEvents()).toBe(n0);
        const pinned = JSON.parse(JSON.stringify(renamed));
        pinned.sections.site_hub.pinned = 2;
        await writeAs(pinned);
        expect(await countEvents()).toBe(n0 + 1);
      } finally {
        await admin.api.call('put', `${FLOWS}/orchestration-settings`, OFF);
        if (original === null) {
          await db.query("DELETE FROM settings WHERE key = 'ui.features'");
        } else {
          await db.query(
            "UPDATE settings SET value = $1::jsonb, updated_at = now() WHERE key = 'ui.features'",
            [JSON.stringify(original)]);
        }
      }
    } finally {
      await releaseUiFeaturesLock(uiLock);
    }
  });
});
