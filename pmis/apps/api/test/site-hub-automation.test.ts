import { randomBytes, randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  buildSiteHubSourceEvent,
  siteHubActionEmitsEvent,
  siteHubGenerationDecision,
  siteHubRetryDecision,
} from '../src/pmo-path/site-hub-automation.rules';
import { beginAs, startApp, superDb } from './helpers';
import { type Actor, plainAdmin } from './wf-helpers';

/**
 * Site Hub automation generation guard (Master decision 450, item 9662,
 * slice 3; carrier #1156; migration 12415). Existing engines only: PLC in
 * pmo-path, WBS/Sequence in pmo-wbs, automation-flows +
 * automation_emit_event + fire log/outbox, launch waves register.
 * No generation before activation + site/wave joined to plan + gate, no
 * closed/cancelled package, no site moved without approval, list
 * open/rename/reorder emits no event, one source write = one deduped
 * event, disabled prevents, failure is in the run log, retry duplicates
 * nothing.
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
  await db.query('SELECT pg_advisory_unlock(7704297)');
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
      actorId: admin.user.id, event: 'updated' as const,
    };
    const a = buildSiteHubSourceEvent(base);
    const b = buildSiteHubSourceEvent(base);
    expect(a.occurrenceKey).toBe(`register:${base.entityId}:v1:2:updated`);
    expect(b.occurrenceKey).toBe(a.occurrenceKey);
    expect(a.subject).toMatchObject({ occurrence_key: a.occurrenceKey, register_key: 'dismantle' });
    expect(() => buildSiteHubSourceEvent({ ...base, action: 'rename_list' }))
      .toThrow(/emits no event/);
  });

  it('retry: fired duplicates nothing, failed retries from the run log, new applies once', () => {
    const key = 'register:x:v1:1:created';
    expect(siteHubRetryDecision({ occurrenceKey: key, firedOccurrenceKeys: [key], failedOccurrenceKeys: [] }).decision)
      .toBe('duplicate_noop');
    expect(siteHubRetryDecision({ occurrenceKey: key, firedOccurrenceKeys: [], failedOccurrenceKeys: [key] }).decision)
      .toBe('retry_from_run_log');
    expect(siteHubRetryDecision({ occurrenceKey: key, firedOccurrenceKeys: [], failedOccurrenceKeys: [] }).decision)
      .toBe('apply_once');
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
    try {
      await db.query(
        `INSERT INTO rollout_plan_lines (plan_id, line_no, site_code, activity_code, diff_action)
         VALUES ($1, 1, 'NO-SITE', 'ACT1', 'create')`, [planId]);
      const blockers = await db.query('SELECT site_hub_generation_blockers($1) AS j', [planId]);
      expect(blockers.rows[0].j.allowed).toBe(false);
      expect(blockers.rows[0].j.blockers).toEqual(expect.arrayContaining([
        'project_not_activated', 'gate_not_passed', 'site_not_joined_to_plan',
      ]));
      await expect(db.query(
        "UPDATE rollout_plans SET status = 'applied' WHERE id = $1", [planId]))
        .rejects.toThrow(/invalid_transition|generation is blocked/);
      const kept = await db.query('SELECT status FROM rollout_plans WHERE id = $1', [planId]);
      expect(kept.rows[0].status).toBe('approved');

      await db.query("UPDATE projects SET status = 'active' WHERE id = $1", [projectId]);
      await db.query(
        `INSERT INTO pmo_stage_gate_decisions
           (gate_key, subject_kind, subject_id, round, decision, decided_by, note)
         VALUES ('plan', 'project', $1, 1, 'go', $2, 'Site Hub guard proof gate')`,
        [projectId, admin.user.id]);
      await db.query(
        "UPDATE rollout_plan_lines SET diff_action = 'skip_done' WHERE plan_id = $1", [planId]);
      const clear = await db.query('SELECT site_hub_generation_blockers($1) AS j', [planId]);
      expect(clear.rows[0].j).toMatchObject({ allowed: true, blockers: [] });
      await db.query("UPDATE rollout_plans SET status = 'applied' WHERE id = $1", [planId]);
      const done = await db.query('SELECT status FROM rollout_plans WHERE id = $1', [planId]);
      expect(done.rows[0].status).toBe('applied');
    } finally {
      await db.query('DELETE FROM rollout_plans WHERE id = $1', [planId]);
      await db.query(
        "DELETE FROM pmo_stage_gate_decisions WHERE subject_kind = 'project' AND subject_id = $1",
        [projectId]);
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
        action: 'source_write', record_id: rec.id, event: 'created',
      });
      expect(first.status, JSON.stringify(first.body)).toBe(200);
      expect(first.body.emitted).toBe(true);
      const second = await admin.api.call('post', '/pmo/plc/site-hub/automation/source-event', {
        action: 'source_write', record_id: rec.id, event: 'created',
      });
      expect(second.body.occurrence_key).toBe(first.body.occurrence_key);
      const notes = await db.query(
        'SELECT count(*)::int AS n FROM notifications WHERE title = $1',
        [`${PREFIX} source created`]);
      expect(notes.rows[0].n).toBe(1);
      const outbox = await db.query(
        'SELECT status FROM automation_event_outbox WHERE dedupe_key = $1',
        [first.body.occurrence_key]);
      expect(outbox.rows).toHaveLength(1);
      expect(outbox.rows[0].status).toBe('done');

      await admin.api.call('put', `${FLOWS}/orchestration-settings`, OFF);
      const rec2 = await insertRecord(key);
      const prevented = await admin.api.call('post', '/pmo/plc/site-hub/automation/source-event', {
        action: 'source_write', record_id: rec2.id, event: 'created',
      });
      expect(prevented.body).toMatchObject({ emitted: false });
      expect(prevented.body.emit.status).toBe('off');
      const stillOne = await db.query(
        'SELECT count(*)::int AS n FROM notifications WHERE title = $1',
        [`${PREFIX} source created`]);
      expect(stillOne.rows[0].n).toBe(1);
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
    const occurrence = `register:${rec.entity_id}:v1:1:updated`;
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
        'SELECT count(*)::int AS n FROM notifications WHERE title = $1',
        [`${PREFIX} source recovered`]);
      expect(notes.rows[0].n).toBe(1);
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

  it('renaming/reordering the Site Hub list emits no settings event; other changes still do', async () => {
    await admin.api.call('put', `${FLOWS}/orchestration-settings`, OFF);
    const before = await db.query("SELECT value FROM settings WHERE key = 'ui.features'");
    const original = before.rows[0]?.value ?? null;
    expect(original).toBeTruthy();
    const withHub = (hub: Record<string, unknown>) => {
      const value = JSON.parse(JSON.stringify(original));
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
  });
});
