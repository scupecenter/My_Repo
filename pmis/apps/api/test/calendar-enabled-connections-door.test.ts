import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, superDb } from './helpers';

/** 9365: calendar_enabled_connections() opens only inside the signed context of the calendar sync job. */
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

const call = async (job: string | null): Promise<string> => {
  await db.query('BEGIN');
  try {
    if (job) await beginAs(db, null, { via: 'job', jobName: job });
    await db.query('SELECT calendar_enabled_connections()');
    return 'ok';
  } catch (e) {
    return (e as Error).message;
  } finally {
    await db.query('ROLLBACK');
  }
};

describe('calendar_enabled_connections door', () => {
  it('refuses a user-less call outside the sync job context', async () => {
    expect(await call(null)).toMatch(/calendar sync job context required/);
    expect(await call('mail_send')).toMatch(/calendar sync job context required/);
  });
  it('answers inside the calendar_sync job context', async () => {
    expect(await call('calendar_sync')).toBe('ok');
  });
});
