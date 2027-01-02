import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { restoreAutomationOrchestrationOff, startApp, superDb } from './helpers';
import { PROC, createRec, post, team, withHolders } from './reg-helpers';
import { makeTask } from './wf-helpers';

/**
 * Wave 0 LINK-04 (migration 202612311244): with the automation Transition
 * switch on, approving a procurement record that matches a
 * register_task_sources row links the open task and closes it through the
 * register door. The task is created after submission, so the record has
 * no task_id yet and only the approval trigger can link it. A record
 * with no open matching task approves without linking. The orchestration switch is shared, so this suite
 * serialises on the automation-flows lock and restores OFF after each
 * test whatever happens.
 */
let app: NestExpressApplication;
let db: PgClient;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
beforeEach(async () => {
  await db.query('SELECT pg_advisory_lock(7704297)');
  await db.query(
    `UPDATE settings SET value = value || '{"enabled": true, "transition": true,
       "event_intake": false, "outbox": false}'::jsonb, updated_at = now()
      WHERE key = 'automation.orchestration'`,
  );
});
afterEach(async () => {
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

async function approveSubmitted(t: Awaited<ReturnType<typeof team>>, id: string, version: number) {
  let res = { status: 200, body: { state: 'in_approval', version } as Record<string, any> };
  for (let i = 0; i < 4 && res.body.state !== 'approved'; i++) {
    if (res.body.state === 'in_review') {
      res = await withHolders(db, t, () => post(t.review.api, t.key, id, 'review', res.body.version));
    } else {
      await t.approve.api.stepUp(t.approve.user.password);
      res = await withHolders(db, t, () => post(t.approve.api, t.key, id, 'approve', res.body.version));
    }
    expect(res.status, JSON.stringify(res.body)).toBe(200);
  }
  return res.body as Record<string, any>;
}

describe('LINK-04 approval links and closes the source task', () => {
  it('procurement approval links the open B1 task and closes it through the door', async () => {
    const t = await team(app, db, 'procurement', 'procurement', 7);
    await withHolders(db, t, async () => ({ status: 0 }));
    const rec = await createRec(t, { ...PROC, pr_no: `PR-LINK04-${Date.now()}` });
    const submitted = await withHolders(db, t, () => post(t.entry.api, t.key, rec.id, 'submit', rec.version));
    expect(submitted.status, JSON.stringify(submitted.body)).toBe(200);
    expect(submitted.body.state).not.toBe('approved');
    const before = await db.query('SELECT task_id FROM register_records WHERE id = $1', [rec.id]);
    expect(before.rows[0].task_id).toBeNull();

    const taskId = await makeTask(db, t.site, 'B1', 'open', { levels: 1 });
    const approved = await approveSubmitted(t, rec.id, submitted.body.version);
    expect(approved.state).toBe('approved');

    const record = await db.query('SELECT task_id FROM register_records WHERE id = $1', [rec.id]);
    expect(record.rows[0].task_id).toBe(taskId);
    const task = await db.query('SELECT state, actual_date FROM task_instances WHERE id = $1', [taskId]);
    expect(task.rows[0].state).toBe('approved');
    expect(task.rows[0].actual_date).not.toBeNull();
    const audit = await db.query(
      `SELECT count(*)::int AS n FROM audit_log
        WHERE action = 'register_approval_task_linked' AND entity_id = $1`,
      [rec.entity_id],
    );
    expect(audit.rows[0].n).toBe(1);
  });

  it('no open matching task: approval succeeds without linking', async () => {
    const t = await team(app, db, 'procurement', 'procurement', 7);
    await withHolders(db, t, async () => ({ status: 0 }));
    const rec = await createRec(t, { ...PROC, pr_no: `PR-LINK04-NEG-${Date.now()}` });
    const submitted = await withHolders(db, t, () => post(t.entry.api, t.key, rec.id, 'submit', rec.version));
    expect(submitted.status, JSON.stringify(submitted.body)).toBe(200);
    const taskId = await makeTask(db, t.site, 'B1', 'approved', { levels: 1 });
    const approved = await approveSubmitted(t, rec.id, submitted.body.version);
    expect(approved.state).toBe('approved');
    const record = await db.query('SELECT task_id FROM register_records WHERE id = $1', [rec.id]);
    expect(record.rows[0].task_id).toBeNull();
    const task = await db.query('SELECT state FROM task_instances WHERE id = $1', [taskId]);
    expect(task.rows[0].state).toBe('approved');
  });

  it('the trigger body uses the register door and has no ambiguous code reference', async () => {
    const def = await db.query(
      `SELECT pg_get_functiondef('public.register_approval_task_link_trg()'::regprocedure) AS def`,
    );
    expect(def.rows[0].def).toContain('reg_complete_task');
    expect(def.rows[0].def).toContain('reg_source_matches');
    expect(def.rows[0].def).not.toContain('d.code = code');
  });
});
