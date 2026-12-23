import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, superDb } from './helpers';

/**
 * 99990: safe activation for the four fail-closed loops (sales_readiness,
 * ext_sync, jira_sync, approval_escalation). Seeded OFF, no blind toggle,
 * prerequisites + a recorded passing test + step-up before activation,
 * safe refusal naming the missing condition, deactivation always, audit.
 * Every case runs in a transaction that rolls back.
 */
let db: PgClient;
let adminId: string;
beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
});
afterAll(async () => {
  await db.end();
});

const CODES = ['sales_readiness', 'ext_sync', 'jira_sync', 'approval_escalation'];
const stepup = { stepupUntil: new Date(Date.now() + 300_000) };

type Item = {
  code: string; is_active: boolean; missing: string[]; can_activate: boolean;
  checks: { key: string; ok: boolean }[];
  last_test: { ok: boolean } | null;
};
type Board = { version: number; can_edit: boolean; items: Item[]; tested?: { code: string; ok: boolean } };

async function board(): Promise<Board> {
  const r = await db.query('SELECT loop_activation_json() AS r');
  return r.rows[0].r as Board;
}
const item = (b: Board, code: string): Item => b.items.find((i) => i.code === code) as Item;

/** Deterministic starting point inside the rollback transaction. */
async function resetLoops(): Promise<void> {
  await db.query(`UPDATE job_registry SET is_active = false WHERE code = ANY($1)`, [CODES]);
  await db.query(`DELETE FROM loop_activation_tests WHERE code = ANY($1)`, [CODES]);
  await db.query(
    `INSERT INTO settings (key, value, description, updated_at)
     VALUES ('approvals.engine', '{"enabled": false, "escalate_workdays": 3}'::jsonb, 'test', now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
  await db.query(
    `INSERT INTO settings (key, value, description, updated_at)
     VALUES ('sales.protection', '{"enabled": true, "require_signed_license": true}'::jsonb, 'test', now())
     ON CONFLICT (key) DO UPDATE SET value = jsonb_set(settings.value, '{enabled}', 'true'::jsonb)`);
  for (const kind of ['erp', 'jira']) {
    await db.query(`SELECT ext_setting_save($1, false, '{}'::jsonb, NULL, true, 'loop activation test reset')`, [kind]);
  }
}

async function inTx(step: boolean, fn: () => Promise<void>): Promise<void> {
  await db.query('BEGIN');
  try {
    await beginAs(db, adminId, step ? stepup : {});
    await resetLoops();
    await fn();
  } finally {
    await db.query('ROLLBACK');
  }
}

/** Run a statement that must refuse, without aborting the transaction. */
async function refuses(sql: string, params: unknown[], pattern: RegExp): Promise<void> {
  await db.query('SAVEPOINT refuse');
  await expect(db.query(sql, params)).rejects.toThrow(pattern);
  await db.query('ROLLBACK TO SAVEPOINT refuse');
  await db.query('RELEASE SAVEPOINT refuse');
}

describe('loop activation guard (99990)', () => {
  it('lists the four loops off by default with their prerequisites and missing keys', async () => {
    await inTx(false, async () => {
      const b = await board();
      expect(b.items.map((i) => i.code)).toEqual(CODES);
      for (const i of b.items) {
        expect(i.is_active).toBe(false);
        expect(i.can_activate).toBe(false);
        expect(i.last_test).toBeNull();
        expect(i.checks.length).toBeGreaterThanOrEqual(3);
      }
      expect(item(b, 'ext_sync').missing).toContain('integration_enabled');
      expect(item(b, 'ext_sync').missing).toContain('company_code_present');
      expect(item(b, 'jira_sync').missing).toContain('project_key_present');
      expect(item(b, 'approval_escalation').missing).toContain('approval_engine_enabled');
      expect(item(b, 'sales_readiness').missing).toEqual([]);
    });
  });

  it('the generic registry save cannot switch a fail-closed loop on blindly', async () => {
    await inTx(true, async () => {
      for (const code of CODES) {
        await refuses(
          `SELECT admin_save_job_registry($1::jsonb, 'blind toggle attempt', NULL)`,
          [JSON.stringify([{ code, is_active: true }])],
          /Loop activation refused/);
      }
      const b = await board();
      for (const i of b.items) expect(i.is_active).toBe(false);
    });
  });

  it('activation without a passing test is refused safely and stays off', async () => {
    await inTx(true, async () => {
      const b = await board();
      await refuses(
        `SELECT admin_set_loop_activation('sales_readiness', true, 'activate without test', $1)`,
        [b.version], /run the activation test first/);
      expect(item(await board(), 'sales_readiness').is_active).toBe(false);
    });
  });

  it('activation without a step-up is refused even after a passing test', async () => {
    await inTx(false, async () => {
      const t = await db.query(`SELECT admin_test_loop_activation('sales_readiness', 'pre-activation test') AS r`);
      expect((t.rows[0].r as Board).tested?.ok).toBe(true);
      const b = await board();
      expect(item(b, 'sales_readiness').can_activate).toBe(true);
      await refuses(
        `SELECT admin_set_loop_activation('sales_readiness', true, 'activate without step-up', $1)`,
        [b.version], /step_up_required/);
      expect(item(await board(), 'sales_readiness').is_active).toBe(false);
    });
  });

  it('a missing prerequisite fails the test, names the condition and blocks activation', async () => {
    await inTx(true, async () => {
      const t = await db.query(`SELECT admin_test_loop_activation('ext_sync', 'pre-activation test') AS r`);
      const tested = t.rows[0].r as Board;
      expect(tested.tested?.ok).toBe(false);
      expect(item(tested, 'ext_sync').is_active).toBe(false);
      const audit = await db.query(
        `SELECT count(*)::int AS n FROM audit_log WHERE action = 'loop_activation_test' AND entity_id = 'ext_sync'`);
      expect(audit.rows[0].n).toBeGreaterThan(0);
      await refuses(
        `SELECT admin_set_loop_activation('ext_sync', true, 'activate unconfigured erp', $1)`,
        [tested.version], /missing .*integration_enabled/);
      expect(item(await board(), 'ext_sync').is_active).toBe(false);
    });
  });

  it('sales_readiness: test, activate with step-up and version, audit, deactivate without step-up', async () => {
    await inTx(true, async () => {
      await db.query(`SELECT admin_test_loop_activation('sales_readiness', 'pre-activation test')`);
      const b = await board();
      const on = await db.query(
        `SELECT admin_set_loop_activation('sales_readiness', true, 'activate after passing test', $1) AS r`, [b.version]);
      expect(item(on.rows[0].r as Board, 'sales_readiness').is_active).toBe(true);
      const audit = await db.query(
        `SELECT count(*)::int AS n FROM audit_log WHERE action = 'loop_activation_update' AND entity_id = 'sales_readiness'`);
      expect(audit.rows[0].n).toBeGreaterThan(0);
      const b2 = await board();
      await refuses(
        `SELECT admin_set_loop_activation('sales_readiness', false, 'stale version', $1)`,
        [b2.version + 99], /precondition_failed/);
      const off = await db.query(
        `SELECT admin_set_loop_activation('sales_readiness', false, 'deactivate again', $1) AS r`, [b2.version]);
      expect(item(off.rows[0].r as Board, 'sales_readiness').is_active).toBe(false);
    });
  });

  it('ext_sync and jira_sync activate only once their integration is configured', async () => {
    await inTx(true, async () => {
      await db.query(
        `SELECT ext_setting_save('erp', true, $1::jsonb, 'sealed-test-secret', false, 'configure erp for loop test')`,
        [JSON.stringify({ base_url: 'https://erp.example.test', company_code: 'ACME' })]);
      await db.query(
        `SELECT ext_setting_save('jira', true, $1::jsonb, 'sealed-test-secret', false, 'configure jira for loop test')`,
        [JSON.stringify({ base_url: 'https://jira.example.test', project_key: 'OPS' })]);
      for (const code of ['ext_sync', 'jira_sync']) {
        const t = await db.query(`SELECT admin_test_loop_activation($1, 'pre-activation test') AS r`, [code]);
        expect((t.rows[0].r as Board).tested?.ok).toBe(true);
        const b = await board();
        expect(item(b, code).can_activate).toBe(true);
        const on = await db.query(
          `SELECT admin_set_loop_activation($1, true, 'activate after passing test', $2) AS r`, [code, b.version]);
        expect(item(on.rows[0].r as Board, code).is_active).toBe(true);
      }
    });
  });

  it('approval_escalation needs the approval engine on, then activates and its tick runs', async () => {
    await inTx(true, async () => {
      const t0 = await db.query(`SELECT admin_test_loop_activation('approval_escalation', 'pre-activation test') AS r`);
      expect((t0.rows[0].r as Board).tested?.ok).toBe(false);
      await db.query(
        `UPDATE settings SET value = '{"enabled": true, "escalate_workdays": 3}'::jsonb WHERE key = 'approvals.engine'`);
      const t = await db.query(`SELECT admin_test_loop_activation('approval_escalation', 'pre-activation test') AS r`);
      expect((t.rows[0].r as Board).tested?.ok).toBe(true);
      const b = await board();
      const on = await db.query(
        `SELECT admin_set_loop_activation('approval_escalation', true, 'activate after passing test', $1) AS r`, [b.version]);
      expect(item(on.rows[0].r as Board, 'approval_escalation').is_active).toBe(true);
      const tick = await db.query(`SELECT approval_escalation_tick() AS n`);
      expect(Number(tick.rows[0].n)).toBeGreaterThanOrEqual(0);
    });
  });
});
