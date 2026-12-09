import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/** Migration 3912 (U-05): the loops outside jobs.service.ts have a code in job_registry; default ON; a switched-off code is read as off by job_enabled. */
let db: PgClient;
const CODES = ['mail_queue', 'web_push', 'document_text', 'outbound_webhooks', 'export_schedules', 'import_resume', 'job_purge', 'historical_waiver', 'daily_plan'];

beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('scheduler registry, every loop (3912)', () => {
  it('seeds the nine new codes ON next to the original nine, and keeps the safety loops out', async () => {
    const r = await db.query(`SELECT code, is_active, cadence FROM job_registry`);
    const by = new Map(r.rows.map((x) => [x.code as string, x]));
    for (const c of CODES) expect(by.get(c)?.is_active, c).toBe(true);
    expect(by.get('mail_queue')?.cadence).toBe('minutes');
    expect(r.rows.length).toBeGreaterThanOrEqual(18);
    for (const c of ['alert_evaluation', 'backup_missing', 'reset_cooloff']) expect(by.has(c)).toBe(false);
  });

  it('job_enabled reads the switch of a new code and a missing code stays ON', async () => {
    await db.query('BEGIN');
    await db.query(`UPDATE job_registry SET is_active = false WHERE code = 'mail_queue'`);
    expect((await db.query(`SELECT job_enabled('mail_queue') AS on`)).rows[0].on).toBe(false);
    expect((await db.query(`SELECT job_enabled('web_push') AS on`)).rows[0].on).toBe(true);
    expect((await db.query(`SELECT job_enabled('not_a_loop') AS on`)).rows[0].on).toBe(true);
    await db.query('ROLLBACK');
  });
});
