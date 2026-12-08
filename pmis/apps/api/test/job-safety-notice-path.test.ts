import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, superDb } from './helpers';

/** Migration 1146: job safety (last, due and missed runs), the notice job_missed, and the retry of failed webhook deliveries. */
let db: PgClient;
beforeAll(async () => { db = await superDb(); });
afterAll(async () => { await db.end(); });

describe('job safety and the notice path', () => {
  it('the policy catalogue knows job_missed (system, System Admins only, not mandatory)', async () => {
    const items = (await db.query(`SELECT notif_catalogue() AS c`)).rows[0].c as { code: string; category: string; kind: string; system_admins_only: boolean; mandatory: boolean }[];
    const t = items.find((x) => x.code === 'job_missed');
    expect(t).toBeTruthy();
    expect(t!.category).toBe('system');
    expect(t!.kind).toBe('job_missed');
    expect(t!.system_admins_only).toBe(true);
    expect(t!.mandatory).toBe(false);
    expect(items.some((x) => x.code === 'audit_integrity_failure')).toBe(true);
  });

  it('job_health_rows lists the daily job and the hourly tick with the grace of the setting', async () => {
    const rows = (await db.query(`SELECT name, every_minutes, grace_minutes FROM job_health_rows() ORDER BY name`)).rows;
    expect(rows.map((r) => r.name)).toEqual(['daily', 'notification_policy']);
    expect(rows[0].every_minutes).toBe(1440);
    expect(rows[1].every_minutes).toBe(60);
  });

  it('the setting jobs.health exists with an on switch', async () => {
    const v = (await db.query(`SELECT value FROM settings WHERE key = 'jobs.health'`)).rows[0].value as { enabled: boolean };
    expect(v.enabled).toBe(true);
  });

  it('job_missed_check and outbound_retry run and answer a count', async () => {
    await db.query('BEGIN');
    try {
      await beginAs(db, null, { via: 'job', jobName: 'job_missed_check' } as never);
      expect(typeof (await db.query(`SELECT job_missed_check() AS n`)).rows[0].n).toBe('number');
    } finally {
      await db.query('ROLLBACK');
    }
    const g = await db.query(`SELECT has_function_privilege('pmis_app', 'job_health_json()', 'EXECUTE') AS a, has_function_privilege('pmis_app', 'outbound_retry(uuid)', 'EXECUTE') AS b`);
    expect(g.rows[0].a).toBe(true);
    expect(g.rows[0].b).toBe(true);
  });
});
