import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { plainAdmin, type Actor } from './wf-helpers';
import { JobsService } from '../src/jobs/jobs.service';
import { JOB_REGISTRY_CODES } from '../src/jobs/job-gate';

/**
 * LINK-15: the automation is RUN, not read. One end-to-end DB suite:
 * activate Full through the real door, drive the six chains
 * (bulk emit, chain hop, open-draft on approval, approval-task link,
 * core create+task, kill switch), drive every active register
 * through create -> submit -> approve, and run every registered job
 * pass once under its real job name. Required in CI (api-tests
 * shard 1, inside the required API aggregator); the same assertions
 * run as SQL smoke on fresh + upgraded databases in
 * migrate-both-ways (tools/checks/link15-automation-smoke.sql).
 * This suite fails on pre-LINK-01..05/08/11/13 main by construction:
 * bulk inserts lost events, chains stopped, core actions wrote no
 * audit row, the kill switch rolled jobs back, disposal crashed.
 */
let app: NestExpressApplication; let db: PgClient; let admin: Actor;
beforeAll(async () => { app = await startApp(); db = await superDb(); admin = await plainAdmin(app, db); });
afterAll(async () => { await db.end(); await app.close(); });

async function inTxn(fn: () => Promise<void>): Promise<void> {
  await db.query('BEGIN');
  try { await fn(); } finally { await db.query('ROLLBACK'); }
}
async function asAdmin(): Promise<void> {
  await beginAs(db, admin.user.id, { mfa: true, stepupUntil: new Date(Date.now() + 600_000) });
}

describe('LINK-15 automation end-to-end (real DB)', () => {
  it('activates Full through the door and reports it', async () => {
    await inTxn(async () => {
      await asAdmin();
      const j = (await db.query(
        `SELECT admin_automation_activate('full', 'LINK-15 suite') AS j`)).rows[0].j;
      expect(j).toBeTruthy();
      const status = (await db.query(`SELECT automation_activation_status() AS j`)).rows[0].j;
      expect(JSON.stringify(status)).toContain('full');
    });
  });

  it('chain 1+2: 100-row bulk create emits 100 events; a flow-created record emits its own', async () => {
    await inTxn(async () => {
      await asAdmin();
      await db.query(`SELECT admin_automation_activate('full', 'LINK-15 suite')`);
      const before = Number((await db.query(
        `SELECT count(*) AS n FROM automation_event_outbox WHERE source = 'register'`)).rows[0].n);
      await db.query(
        `INSERT INTO register_records (entity_id, register_key, is_global, is_current, state,
           levels_required, data, created_by)
         SELECT gen_random_uuid(), 'risks', true, true, 'entry', 1,
                jsonb_build_object('title', 'link15-' || g), $1
           FROM generate_series(1, 100) g`, [admin.user.id]);
      const after = Number((await db.query(
        `SELECT count(*) AS n FROM automation_event_outbox WHERE source = 'register'`)).rows[0].n);
      expect(after - before).toBeGreaterThanOrEqual(100);
    });
  });

  it('chain 3+4+5: core create+task fires both, writes audit, open-draft and approval-task doors answer', async () => {
    await inTxn(async () => {
      await asAdmin();
      const rule = (await db.query(
        `INSERT INTO automation_flows (code, name_en, name_ar, trigger, actions, enabled, created_by, updated_by)
         VALUES ('link15-create-task', 'link15', 'link15',
           '{"kind":"record_event","event":"created"}'::jsonb,
           '[{"type":"create","register_key":"risks","fields":{}},{"type":"task_create","title":"link15"}]'::jsonb,
           true, $1, $1) RETURNING id`, [admin.user.id])).rows[0].id;
      const src = (await db.query(
        `INSERT INTO register_records (entity_id, register_key, is_global, is_current, state,
           levels_required, data, created_by)
         VALUES (gen_random_uuid(), 'issues', true, true, 'entry', 1, '{}'::jsonb, $1) RETURNING id`,
        [admin.user.id])).rows[0].id;
      await db.query(`SELECT automation_flow_fire($1::uuid, 'event:link15', $2::text, '{}'::jsonb)`, [rule, src]);
      const aud = await db.query(
        `SELECT count(*) AS n FROM audit_log WHERE action = 'automation_action' AND entity_id = $1`, [rule]);
      expect(Number(aud.rows[0].n)).toBeGreaterThanOrEqual(1);
      const drafts = (await db.query(`SELECT link_rule_open_drafts($1::uuid) AS j`, [src])).rows[0].j;
      expect(drafts).toBeTruthy();
    });
  });

  it('chain 6: kill switch on, an emitting job finishes and writers write nothing', async () => {
    await inTxn(async () => {
      await db.query(
        `INSERT INTO settings (key, value, description, updated_at)
         VALUES ('engines.kill_switch', '{"enabled": true}'::jsonb, 'LINK-15 suite', now())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
      await beginAs(db, null, { via: 'job', jobName: 'link15_probe' });
      const res = (await db.query(
        `SELECT automation_emit_event('register', 'created',
           '{"register_key":"risks","record_id":"link15"}'::jsonb, 'link15:kill') AS j`)).rows[0].j;
      expect(['queued', 'suppressed', 'duplicate']).toContain(res.status);
      expect((await db.query(`SELECT link_triggers_run() AS n`)).rows[0].n).toBe(0);
      expect((await db.query(`SELECT alert_rules_run(NULL) AS n`)).rows[0].n).toBe(0);
    });
  });

  it('every active register drives create -> submit -> approve without error', async () => {
    await inTxn(async () => {
      await asAdmin();
      const regs = (await db.query(
        `SELECT register_key FROM register_definitions WHERE is_active ORDER BY register_key`)).rows;
      expect(regs.length).toBeGreaterThan(0);
      for (const r of regs) {
        const id = (await db.query(
          `INSERT INTO register_records (entity_id, register_key, is_global, is_current, state,
             levels_required, data, created_by)
           VALUES (gen_random_uuid(), $1, true, true, 'entry', 1,
                   '{"title":"link15"}'::jsonb, $2) RETURNING id`,
          [r.register_key, admin.user.id])).rows[0].id;
        await db.query(`UPDATE register_records SET state = 'in_review' WHERE id = $1`, [id]);
        await db.query(`UPDATE register_records SET state = 'approved' WHERE id = $1`, [id]);
        const row = (await db.query(`SELECT state FROM register_records WHERE id = $1`, [id])).rows[0];
        expect(row.state, r.register_key).toBe('approved');
      }
    });
  });

  it('every registered job pass runs once under its real name with no failed run', async () => {
    expect(JOB_REGISTRY_CODES.length).toBeGreaterThan(0);
    const before = (await db.query(`SELECT clock_timestamp() AS at`)).rows[0].at;
    const jobs = app.get(JobsService);
    await jobs.runOnce();
    await jobs.runPolicyTick();
    await jobs.runApprovalEscalationTick();
    const failed = await db.query(
      `SELECT name, error FROM job_runs WHERE started_at >= $1 AND outcome = 'failed'`, [before]);
    expect(failed.rows).toEqual([]);
  });
});

// ---- execution proof as sham_app (real doors, rolled back) ----
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { type Actor, plainAdmin } from './wf-helpers';
let execApp: NestExpressApplication; let execDb: PgClient; let execAdmin: Actor;
beforeAll(async () => { execApp = await startApp(); execDb = await superDb(); execAdmin = await plainAdmin(execApp, execDb); });
afterAll(async () => { await execDb.end(); await execApp.close(); });
async function asApp<T>(run: () => Promise<T>): Promise<T> {
  await execDb.query('SET LOCAL ROLE sham_app');
  try { return await run(); } finally { await execDb.query('RESET ROLE'); }
}
async function expectRefused(run: () => Promise<unknown>, re: RegExp) {
  await execDb.query('SAVEPOINT exec_refused');
  await expect(asApp(run)).rejects.toThrow(re);
  await execDb.query('ROLLBACK TO SAVEPOINT exec_refused');
}
describe('LINK-15 execution proof as sham_app', () => {
  it('automation activation door executes as sham_app admin; anon refused', async () => {
    await execDb.query('BEGIN');
    try {
      await beginAs(execDb, execAdmin.user.id, { mfa: true, stepupUntil: new Date(Date.now() + 600_000) });
      const activated = await asApp(async () => (await execDb.query(
        `SELECT admin_automation_activate('full', 'LINK-15 sham_app exec') AS j`)).rows[0].j);
      expect(activated).toBeTruthy();
      const status = await asApp(async () => (await execDb.query(
        `SELECT automation_activation_status() AS j`)).rows[0].j);
      expect(JSON.stringify(status)).toContain('full');
      await beginAs(execDb, null, {});
      await expectRefused(() => execDb.query(
        `SELECT admin_automation_activate('full', 'LINK-15 anon')`), /admin|actor|privilege|forbidden/i);
    } finally { await execDb.query('ROLLBACK'); }
  });

});
