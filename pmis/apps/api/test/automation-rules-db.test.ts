import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, makeUser, superDb } from './helpers';

/** Run against the migrated scratch database in CI, not a mock. */
let db: Client;
let adminId: string;
let userId: string;
beforeAll(async () => { db = await superDb(); adminId = (await makeAdmin(db)).id; userId = (await makeUser(db)).id; });
afterAll(async () => { if (db) await db.end(); });
const withActor = async (actor: string, work: () => Promise<void>) => {
  await db.query('BEGIN');
  try { await beginAs(db, actor); await work(); } finally { await db.query('ROLLBACK'); }
};

describe('automation rule SQL doors, migration 1170', () => {
  it('refuses a non-admin and leaves configuration untouched', async () => {
    await withActor(userId, async () => {
      await expect(db.query('SELECT automation_rules_json()')).rejects.toThrow();
    });
  });

  it('creates, updates with version control, logs a dry run and retires without losing the journal', async () => {
    await withActor(adminId, async () => {
      const catalog = (await db.query('SELECT automation_rules_json() AS j')).rows[0].j;
      const registerKey = catalog.registers[0]?.register_key;
      expect(registerKey).toBeTruthy();
      const rule = { code: `test_${randomUUID().replaceAll('-', '').slice(0, 20)}`, name: 'Test automation', register_key: registerKey, on: 'created', enabled: false, when: [], actions: [{ kind: 'notify', params: { recipient: 'creator', title: 'Test', body: 'Test notice' } }] };
      const created = (await db.query('SELECT automation_rule_save(NULL::uuid,$1::jsonb,$2,NULL::integer) AS j', [JSON.stringify(rule), 'Integration test'])).rows[0].j;
      expect(created.version).toBe(1);
      const updated = (await db.query('SELECT automation_rule_save($1::uuid,$2::jsonb,$3,1) AS j', [created.id, JSON.stringify({ ...rule, enabled: true }), 'Enable test'])).rows[0].j;
      expect(updated.version).toBe(2);
      await db.query('SAVEPOINT stale');
      await expect(db.query('SELECT automation_rule_save($1::uuid,$2::jsonb,$3,1)', [created.id, JSON.stringify(rule), 'Stale update'])).rejects.toThrow();
      await db.query('ROLLBACK TO SAVEPOINT stale');
      await db.query('SELECT automation_log_write($1::uuid,$2::uuid,true,true,$3::jsonb)', [created.id, randomUUID(), JSON.stringify([{ kind: 'notify', summary: 'Would notify', ok: true }])]);
      await db.query('SELECT automation_rule_delete($1::uuid,$2)', [created.id, 'Retire tested rule']);
      const log = (await db.query('SELECT automation_rule_log_json($1::uuid) AS j', [created.id])).rows[0].j;
      expect(log.items).toHaveLength(1);
      expect(log.items[0].dry_run).toBe(true);
      const listed = (await db.query('SELECT automation_rules_json() AS j')).rows[0].j;
      expect(listed.rules.find((r: { id: string }) => r.id === created.id).enabled).toBe(false);
      const reset = await db.query("SELECT tbl, action FROM data_reset_plan() WHERE tbl IN ('automation_rules','automation_rule_log') ORDER BY tbl");
      expect(reset.rows).toEqual([{ tbl: 'automation_rule_log', action: 'log' }, { tbl: 'automation_rules', action: 'keep' }]);
    });
  });
});
