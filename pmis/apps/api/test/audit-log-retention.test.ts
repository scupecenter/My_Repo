import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, loggedIn, makeUser, startApp } from './helpers';
import { LogsService } from '../src/logs/logs.service';
import { JobRunsService } from '../src/logs/job-runs.service';
import { plainAdmin } from './wf-helpers';

/**
 * Migration 1844: the Audit Log keeps logs.retention.audit_log_days (default and floor 365). The nightly purge archives the expired
 * prefix into audit_log_archive in the same transaction, then deletes it and bumps purged_through, and the chain verifies past the
 * purge. The archive is append-only, definer-written, and read by a System Admin through audit_archive_read.
 */
let app: NestExpressApplication;
let db: PgClient;

beforeAll(async () => {
  // Own database (TEST_DATABASE_URL_AUDRET, see global-setup): the purge takes the expired chain prefix, so no
  // parallel suite may seal younger audit rows into it, and the retention/context key are this suite's alone.
  app = await startApp({ databaseUrl: process.env.TEST_DATABASE_URL_AUDRET as string });
  db = new PgClient({ connectionString: process.env.TEST_SUPER_URL_AUDRET });
  await db.connect();
});
afterAll(async () => {
  await db.end();
  await app.close();
});

async function oldRow(days: number, action: string): Promise<number> {
  const r = await db.query(
    `INSERT INTO audit_log ("at", action, entity_type, entity_id, reason) VALUES (now() - make_interval(days => $1), $2, 'test', $3, 'retention test') RETURNING id`,
    [days, action, `ret-${action}`]);
  return Number(r.rows[0].id);
}

describe('migration 1844: audit_log retention', () => {
  it('retention defaults to 365 days and set/get validates the floor', async () => {
    const j = (await db.query('SELECT log_retention_json() AS j')).rows[0].j;
    expect(j.audit_log_days).toBe(365);

    const adm = await plainAdmin(app, db);
    // beginAs signs for one transaction: the context and every door call it covers share that transaction.
    await db.query('BEGIN');
    // log_actor_stepped_up reads the session row (stepup_at), so the context must carry plainAdmin's stepped-up session id.
    const sess = (await db.query('SELECT id FROM user_sessions WHERE user_id = $1 AND revoked_at IS NULL ORDER BY stepup_at DESC NULLS LAST LIMIT 1', [adm.user.id])).rows[0];
    await beginAs(db, adm.user.id, { sessionId: sess.id, stepupUntil: new Date(Date.now() + 600_000) });
    const cur = (await db.query('SELECT log_retention_json() AS j')).rows[0].j;
    await db.query('SAVEPOINT below_floor');
    await expect(
      db.query('SELECT log_set_retention($1::int, $2::int, $3::int, $4, $5::int)', [cur.system_log_days, cur.security_log_days, 300, 'below the floor', cur.version]),
    ).rejects.toThrow();
    await db.query('ROLLBACK TO SAVEPOINT below_floor');
    const up = (await db.query('SELECT log_set_retention($1::int, $2::int, $3::int, $4, $5::int) AS j', [cur.system_log_days, cur.security_log_days, 400, 'keep the audit a little longer', cur.version])).rows[0].j;
    expect(up.audit_log_days).toBe(400);
    const back = (await db.query('SELECT log_set_retention($1::int, $2::int, $3::int, $4, $5::int) AS j', [cur.system_log_days, cur.security_log_days, 365, 'back to the default', cur.version + 1])).rows[0].j;
    expect(back.audit_log_days).toBe(365);
    await db.query('COMMIT');
    expect((await db.query(`SELECT 1 FROM audit_log WHERE action IN ('log_retention_set', 'log_retention_reduced') AND entity_id = 'logs.retention'`)).rowCount).toBeGreaterThanOrEqual(2);
  });

  it('the purge archives the expired prefix, deletes it and the chain verifies past it; the reader doors the archive', async () => {
    // The purge takes the expired chain prefix only: rows already in the log are younger, so mark that prefix as
    // already purged (as a log that has run past its retention would be) before the expired row is sealed.
    await db.query(`UPDATE log_chain_heads SET purged_through = seq WHERE log = 'audit'`);
    const oldId = await oldRow(400, 'retention_old');
    // A young row sealed between the mark above and the expired row would sit ahead of it in the chain and block the prefix
    // purge for good; anchor purged_through to just before the expired row so the prefix starts at it.
    await db.query(`UPDATE log_chain_heads SET purged_through = (SELECT seq - 1 FROM audit_log_chain WHERE audit_id = $1) WHERE log = 'audit'`, [oldId]);
    const newId = await oldRow(10, 'retention_new');

    // The purge runs only as the signed log_purge job (migration 1844 door); the direct SQL call is refused.
    const n = await app.get(JobRunsService).purge();
    expect(n).toBeGreaterThanOrEqual(1);
    expect((await db.query('SELECT 1 FROM audit_log WHERE id = $1', [oldId])).rowCount).toBe(0);
    expect((await db.query('SELECT 1 FROM audit_log_archive WHERE id = $1', [oldId])).rowCount).toBe(1);
    expect((await db.query('SELECT 1 FROM audit_log WHERE id = $1', [newId])).rowCount).toBe(1);
    expect((await db.query(`SELECT 1 FROM audit_log WHERE action = 'audit_log.purge'`)).rowCount).toBeGreaterThanOrEqual(1);

    // the archive is append-only, even for the owner
    await expect(db.query('DELETE FROM audit_log_archive WHERE id = $1', [oldId])).rejects.toThrow(/append-only/);

    // the chain verifies past the purge (System Admin)
    const adm = await plainAdmin(app, db, false);
    await db.query('BEGIN');
    await beginAs(db, adm.user.id);
    const v = (await db.query(`SELECT log_verify_chain('audit', NULL, NULL) AS v`)).rows[0].v;
    expect(v.status).toBe('ok');
    expect(Number(v.purged_through)).toBeGreaterThanOrEqual(1);

    // the reader serves the System Admin and refuses anyone without a context
    const rows = await db.query(`SELECT * FROM audit_archive_read('{"no_audit": true}'::jsonb, 100)`);
    expect(rows.rows.some((r) => Number(r.id) === oldId)).toBe(true);
    await db.query('COMMIT');
    await db.query('BEGIN');
    await beginAs(db, null);
    await expect(db.query(`SELECT * FROM audit_archive_read('{}'::jsonb, 10)`)).rejects.toThrow(/System Admin/);
    await db.query('ROLLBACK');
  });

  it('exports the archived prefix as CSV; admin-only, requester-only download, audited (migration 1845)', async () => {
    await db.query(`UPDATE log_chain_heads SET purged_through = seq WHERE log = 'audit'`);
    const exportOldId = await oldRow(390, 'retention_export_old');
    await db.query(`UPDATE log_chain_heads SET purged_through = (SELECT seq - 1 FROM audit_log_chain WHERE audit_id = $1) WHERE log = 'audit'`, [exportOldId]);
    await app.get(JobRunsService).purge();

    const adm = await plainAdmin(app, db);
    const start = await adm.api.call('post', '/audit-log/archive/exports', {}, { 'Idempotency-Key': `k-${Date.now()}` });
    expect(start.status).toBe(202);
    expect(start.body.kind).toBe('audit_archive_export');

    let job: Record<string, any> = start.body;
    for (let i = 0; i < 100 && job.status !== 'done' && job.status !== 'failed'; i++) {
      await app.get(LogsService).idle();
      job = (await adm.api.call('get', `/jobs/${start.body.id}`)).body;
      if (job.status !== 'done' && job.status !== 'failed') await new Promise((r) => setTimeout(r, 50));
    }
    expect(job).toMatchObject({ kind: 'audit_archive_export', status: 'done' });
    expect(job.result.download_path).toBe(`/audit-log/archive/exports/${start.body.id}/download`);

    const file = await adm.api.call('get', `/audit-log/archive/exports/${start.body.id}/download`);
    expect(file.status).toBe(200);
    expect(file.headers['content-type']).toMatch(/text\/csv/);
    expect(file.text).toContain('"archived_at"');
    expect(file.text).toContain('retention_export_old');

    const lastAudit = async (action: string): Promise<Record<string, any>> =>
      (await db.query('SELECT * FROM audit_log WHERE action = $1 ORDER BY id DESC LIMIT 1', [action])).rows[0];
    for (const a of ['audit_archive.export_start', 'audit_archive.export_done', 'audit_archive.export_download'])
      expect((await lastAudit(a)).actor_id).toBe(adm.user.id);

    // the download belongs to the requester alone
    const other = await plainAdmin(app, db);
    expect((await other.api.call('get', `/audit-log/archive/exports/${start.body.id}/download`)).status).toBe(404);
    // and the archive export is System Admin only, no permission key
    const plain = await loggedIn(app, await makeUser(db, { assigned: true }));
    expect((await plain.call('post', '/audit-log/archive/exports', {})).status).toBe(403);
  });

  it('legal hold (off by default) stops every purge door in scope (audit, security, system) until released with step-up', async () => {
    const off = (await db.query('SELECT log_legal_hold_json() AS j')).rows[0].j;
    expect(off).toMatchObject({ enabled: false, active: false, scope: ['audit_log'] });

    const adm = await plainAdmin(app, db);
    const sess = (await db.query('SELECT id FROM user_sessions WHERE user_id = $1 AND revoked_at IS NULL ORDER BY stepup_at DESC NULLS LAST LIMIT 1', [adm.user.id])).rows[0];
    const setHold = async (cfg: Record<string, unknown>, reason: string) => {
      await db.query('BEGIN');
      await beginAs(db, adm.user.id, { sessionId: sess.id, stepupUntil: new Date(Date.now() + 600_000) });
      const cur = (await db.query('SELECT log_legal_hold_json() AS j')).rows[0].j;
      const j = (await db.query('SELECT log_set_legal_hold($1::jsonb, $2, $3::int) AS j', [JSON.stringify(cfg), reason, cur.version])).rows[0].j;
      await db.query('COMMIT');
      return j;
    };
    // enabling needs a matter
    await db.query('BEGIN');
    await beginAs(db, adm.user.id, { sessionId: sess.id, stepupUntil: new Date(Date.now() + 600_000) });
    await expect(db.query(`SELECT log_set_legal_hold('{"enabled":true,"scope":["audit_log"],"matter":""}'::jsonb, 'no matter given', NULL)`)).rejects.toThrow();
    await db.query('ROLLBACK');

    const on = await setHold({ enabled: true, scope: ['audit_log', 'security_log', 'system_log'], matter: 'Case 1844 hold', hold_until: null, notify_on_release: true }, 'hold for the case');
    expect(on).toMatchObject({ enabled: true, active: true, matter: 'Case 1844 hold' });
    expect((await db.query(`SELECT log_legal_hold_active('audit_log') AS a`)).rows[0].a).toBe(true);
    expect((await db.query(`SELECT log_legal_hold_active('security_log') AS a`)).rows[0].a).toBe(true);
    expect((await db.query(`SELECT log_legal_hold_active('system_log') AS a`)).rows[0].a).toBe(true);

    await db.query(`UPDATE log_chain_heads SET purged_through = seq WHERE log = 'audit'`);
    const oldId = await oldRow(400, 'legal_hold_old');
    await db.query(`UPDATE log_chain_heads SET purged_through = (SELECT seq - 1 FROM audit_log_chain WHERE audit_id = $1) WHERE log = 'audit'`, [oldId]);
    // expired rows behind the other two purge doors: system (365-day retention) and security
    // (730-day retention, chain prefix marked purged first, as in the audit case above)
    const sysId = Number((await db.query(
      `INSERT INTO system_log (level, source, message, at) VALUES ('info', 'legal_hold_probe', 'legal_hold_old', now() - interval '400 days') RETURNING id`)).rows[0].id);
    await db.query(`UPDATE log_chain_heads SET purged_through = seq WHERE log = 'security'`);
    const secId = Number((await db.query(
      `INSERT INTO security_log (event, outcome, at, detail) VALUES ('sign_in_succeeded', 'success', now() - interval '800 days', '{"legal_hold_probe": true}'::jsonb) RETURNING id`)).rows[0].id);
    await db.query(`UPDATE log_chain_heads SET purged_through = (SELECT seq - 1 FROM security_log_chain WHERE security_id = $1) WHERE log = 'security'`, [secId]);
    expect(await app.get(JobRunsService).purge()).not.toBeNull();
    expect((await db.query('SELECT 1 FROM audit_log WHERE id = $1', [oldId])).rowCount).toBe(1);
    expect((await db.query('SELECT 1 FROM system_log WHERE id = $1', [sysId])).rowCount).toBe(1);
    expect((await db.query('SELECT 1 FROM security_log WHERE id = $1', [secId])).rowCount).toBe(1);
    expect((await db.query('SELECT 1 FROM audit_log_archive WHERE id = $1', [oldId])).rowCount).toBe(0);

    const released = await setHold({ enabled: false, scope: ['audit_log', 'security_log', 'system_log'], matter: 'Case 1844 hold', hold_until: null, notify_on_release: true }, 'case closed');
    expect(released).toMatchObject({ enabled: false, active: false });
    expect(await app.get(JobRunsService).purge()).not.toBeNull();
    expect((await db.query('SELECT 1 FROM audit_log WHERE id = $1', [oldId])).rowCount).toBe(0);
    expect((await db.query('SELECT 1 FROM audit_log_archive WHERE id = $1', [oldId])).rowCount).toBe(1);
    expect((await db.query('SELECT 1 FROM system_log WHERE id = $1', [sysId])).rowCount).toBe(0);
    expect((await db.query('SELECT 1 FROM security_log WHERE id = $1', [secId])).rowCount).toBe(0);
    for (const a of ['legal_hold_set', 'legal_hold_released'])
      expect((await db.query(`SELECT 1 FROM audit_log WHERE action = $1 AND entity_id = 'logs.legal_hold'`, [a])).rowCount).toBeGreaterThanOrEqual(1);
    expect((await db.query(`SELECT 1 FROM security_alerts WHERE rule = 'legal_hold_released'`)).rowCount).toBeGreaterThanOrEqual(1);
  });
});
