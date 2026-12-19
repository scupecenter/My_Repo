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

  it('writes in the erp_sync job context', async () => {
    await inTx(async () => {
      await beginAs(app, null, { via: 'job', jobName: 'erp_sync' });
      expect((await app.query('SELECT erp_mirror_upsert($1::jsonb) AS n', [JSON.stringify(item)])).rows[0].n).toBe(1);
    });
  });
});
