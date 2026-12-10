import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, loggedIn, makeAdmin, startApp, superDb } from './helpers';

/** 9131 (P-L18): stopping a security loop from the job registry needs the step-up. */
let db: PgClient;
let adminId: string;
beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
});
afterAll(async () => {
  await db.end();
});

const off = (code: string) => `SELECT admin_save_job_registry('[{"code":"${code}","is_active":false}]'::jsonb, 'door test reason', NULL)`;

describe('job registry security loops', () => {
  it.each(['security_alerts', 'integrity_chain', 'malware_rescan', 'log_purge'])('%s cannot be switched off without a step-up', async (code) => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    await expect(db.query(off(code))).rejects.toThrow(/step_up_required/);
    await db.query('ROLLBACK');
  });
  it('with a step-up the loop switches off and the audit row is written; another tick needs none', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId, { stepupUntil: new Date(Date.now() + 300_000) });
    await db.query(off('security_alerts'));
    const a = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'job_registry_update' AND reason = 'door test reason'`);
    expect(a.rows[0].n).toBeGreaterThan(0);
    await db.query('ROLLBACK');
    await db.query('BEGIN');
    await beginAs(db, adminId);
    await db.query(off('weather_refresh'));
    await db.query('ROLLBACK');
  });
});

/** Switching a scheduled job off needs a recent password check. */
let app: NestExpressApplication;
let webDb: PgClient;
beforeAll(async () => {
  app = await startApp();
  webDb = await superDb();
});
afterAll(async () => {
  await app.close();
  await webDb.end();
});

describe('PUT /settings/job-registry', () => {
  it('is refused without a step-up and accepted after one', async () => {
    const admin = await makeAdmin(webDb);
    const api = await loggedIn(app, admin);
    const read = await api.call('get', '/settings/job-registry');
    expect(read.status).toBe(200);
    const body = { version: read.body.version, jobs: [{ code: 'daily_digest', is_active: false }], reason: 'test: stop the digest' };
    const refused = await api.call('put', '/settings/job-registry', body);
    expect(refused.status).toBe(401);
    expect(refused.body.code).toBe('step_up_required');
    expect((await api.stepUp(admin.password)).status).toBe(200);
    const ok = await api.call('put', '/settings/job-registry', body);
    expect(ok.status).toBe(200);
    const back = await api.call('put', '/settings/job-registry', { version: ok.body.version, jobs: [{ code: 'daily_digest', is_active: true }], reason: 'test: switch it back' });
    expect(back.status).toBe(200);
  });
});
