import { randomUUID } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, superDb } from './helpers';

/**
 * Migration 6202 (ML-06): the scheduled geo scan. Its database functions answer only inside the signed background-job context `media_geo_scan` with no
 * signed-in person; a person (an admin included), another job or a plain request is refused.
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

const asJob = async () => { await db.query('BEGIN'); await beginAs(db, null, { via: 'job', jobName: 'media_geo_scan' }); };
const CALLS = [
  'SELECT media_geo_job_state()',
  'SELECT * FROM media_geo_pending_job(10)',
  `SELECT media_geo_put_job('snag_photo', '${randomUUID()}'::uuid, '{}'::jsonb)`,
  'SELECT media_geo_scan_record(1)',
];

describe('media_geo scan job functions (6202)', () => {
  it('refuse a signed-in admin, another job and a plain request', async () => {
    for (const q of CALLS) {
      for (const setup of [() => beginAs(db, adminId), () => beginAs(db, adminId, { via: 'job', jobName: 'media_geo_scan' }), () => beginAs(db, null, { via: 'job', jobName: 'alert_rules' }), () => beginAs(db, null, { via: 'manual' })]) {
        await db.query('BEGIN');
        await setup();
        await expect(db.query(q)).rejects.toThrow(/media_geo_scan job only/);
        await db.query('ROLLBACK');
      }
    }
  });

  it('answer the job: the settings, the pending list, a put for a file that is not there, and one audit row with no actor', async () => {
    await asJob();
    const st = (await db.query('SELECT media_geo_job_state() AS s')).rows[0].s as { enabled: boolean };
    expect(typeof st.enabled).toBe('boolean');
    const pend = (await db.query('SELECT * FROM media_geo_pending_job(500)')).rows;
    expect(pend.length).toBeLessThanOrEqual(200);
    const n0 = (await db.query('SELECT count(*)::int AS n FROM media_geo')).rows[0].n as number;
    await db.query(`SELECT media_geo_put_job('snag_photo', $1::uuid, '{"lat":32.9,"lon":13.1}'::jsonb)`, [randomUUID()]);
    expect((await db.query('SELECT count(*)::int AS n FROM media_geo')).rows[0].n).toBe(n0);
    const left = (await db.query('SELECT media_geo_scan_record(3) AS n')).rows[0].n as number;
    expect(typeof left).toBe('number');
    const aud = (await db.query(`SELECT actor_id, via, job_name, after FROM audit_log WHERE action = 'media_geo_scan_job' ORDER BY id DESC LIMIT 1`)).rows[0];
    expect(aud).toMatchObject({ actor_id: null, via: 'job', job_name: 'media_geo_scan' });
    expect(aud.after.scanned).toBe(3);
    await db.query('ROLLBACK');
  });

  it('registers the tick in the scheduler registry, and writes no audit row when nothing was scanned', async () => {
    expect((await db.query(`SELECT cadence, is_active FROM job_registry WHERE code = 'media_geo_scan'`)).rows[0]).toMatchObject({ cadence: 'hourly', is_active: true });
    await asJob();
    const before = (await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'media_geo_scan_job'`)).rows[0].n as number;
    await db.query('SELECT media_geo_scan_record(0)');
    expect((await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'media_geo_scan_job'`)).rows[0].n).toBe(before);
    await db.query('ROLLBACK');
  });
});
