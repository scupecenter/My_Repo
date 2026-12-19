import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, superDb } from './helpers';

/** FT-34 (migration 12316): erp_mirror_upsert writes only inside the signed context of the erp_sync job. */
describe('erp_mirror_upsert job gate', () => {
  let sup: Client;
  let app: Client;
  const item = [{ item_code: 'GATE-001', name: 'Gate item', unit: 'pc', quantity_on_hand: 1, erp_updated_at: '2026-12-05T10:00:00Z' }];

  beforeAll(async () => {
    sup = await superDb();
    app = new Client({ connectionString: process.env.TEST_DATABASE_URL });
    await app.connect();
  });
  afterAll(async () => {
    await sup.query(`DELETE FROM erp_items WHERE item_code = 'GATE-001'`);
    await app.end();
    await sup.end();
  });

  const inTx = async (fn: () => Promise<void>): Promise<void> => {
    await app.query('BEGIN');
    try {
      await fn();
    } finally {
      await app.query('ROLLBACK');
    }
  };

  it('refuses a call with no job context', async () => {
    await inTx(async () => {
      await expect(app.query('SELECT erp_mirror_upsert($1::jsonb)', [JSON.stringify(item)])).rejects.toThrow();
    });
  });

  it('refuses a call in another job context', async () => {
    await inTx(async () => {
      await beginAs(app, null, { via: 'job', jobName: 'jira_sync' });
      await expect(app.query('SELECT erp_mirror_upsert($1::jsonb)', [JSON.stringify(item)])).rejects.toThrow();
    });
  });

  it('applies the conflict policy: local wins and manual keep the row, external wins overwrites', async () => {
    await inTx(async () => {
      await beginAs(app, null, { via: 'job', jobName: 'erp_sync' });
      const apply = async (rows: unknown, policy: string) =>
        (await app.query('SELECT erp_mirror_apply($1::jsonb, $2::text, 100) AS j', [JSON.stringify(rows), policy])).rows[0].j;
      const v1 = [{ item_code: 'GATE-002', name: 'First', unit: 'pc', quantity_on_hand: 1, erp_updated_at: '2026-12-05T10:00:00Z' }];
      const v2 = [{ item_code: 'GATE-002', name: 'Second', unit: 'pc', quantity_on_hand: 9, erp_updated_at: '2026-12-05T11:00:00Z' }];
      expect(await apply(v1, 'external_wins')).toMatchObject({ stored: 1, skipped: 0, conflicts: 0 });
      expect(await apply(v2, 'local_wins')).toMatchObject({ stored: 0, skipped: 1, conflicts: 0 });
      expect(await apply(v2, 'manual')).toMatchObject({ stored: 0, skipped: 0, conflicts: 1 });
      const kept = await apply([], 'manual');
      expect(kept.items.find((i: { item_code: string }) => i.item_code === 'GATE-002')).toMatchObject({ name: 'First', quantity_on_hand: 1 });
      expect(await apply(v2, 'external_wins')).toMatchObject({ stored: 1, skipped: 0, conflicts: 0 });
      const after = await apply([], 'manual');
      expect(after.items.find((i: { item_code: string }) => i.item_code === 'GATE-002')).toMatchObject({ name: 'Second', quantity_on_hand: 9 });
    });
  });

  it('refuses the apply door outside the erp_sync job context', async () => {
    await inTx(async () => {
      await expect(app.query("SELECT erp_mirror_apply('[]'::jsonb, 'manual'::text, 100) AS j")).rejects.toThrow();
    });
  });

  it('refuses delete connection without an admin actor', async () => {
    await inTx(async () => {
      await expect(app.query("SELECT erp_connection_delete('delete test'::text) AS j")).rejects.toThrow();
    });
  });

  it('writes in the erp_sync job context', async () => {
    await inTx(async () => {
      await beginAs(app, null, { via: 'job', jobName: 'erp_sync' });
      expect((await app.query('SELECT erp_mirror_upsert($1::jsonb) AS n', [JSON.stringify(item)])).rows[0].n).toBe(1);
    });
  });
});
