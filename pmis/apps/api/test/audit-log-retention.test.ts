import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, loggedIn, makeUser, startApp, superDbAulg } from './helpers';
import { LogsService } from '../src/logs/logs.service';
import { plainAdmin } from './wf-helpers';

/**
 * Migration 5085: the Audit Log keeps logs.retention.audit_log_days (default and floor 365). The nightly purge archives the expired
 * prefix into audit_log_archive in the same transaction, then deletes it and bumps purged_through, and the chain verifies past the
 * purge. The archive is append-only, definer-written, and read by a System Admin through audit_archive_read.
 * Its own database (TEST_DATABASE_URL_AULG): the purge takes the oldest prefix of the chain, so the rows the migrations and the seed wrote are aged past the
 * retention first (triggers off for that one statement, as the owner), and no other suite may read its audit rows there.
 */
let app: NestExpressApplication;
let db: Pg;

beforeAll(async () => {
  app = await startApp({ databaseUrl: process.env.TEST_DATABASE_URL_AULG as string });
  db = await superDbAulg();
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

/** Every audit row that exists now is older than the retention, so the purge prefix is the rows written before this call. */
async function ageExisting(): Promise<void> {
  await db.query('BEGIN');
  await db.query(`SET LOCAL session_replication_role = replica`);
  await db.query(`UPDATE audit_log SET "at" = "at" - interval '500 days'`);
  await db.query('COMMIT');
}

/** Runs one statement in the signed log_purge job context, committed (the purge job's own shape). */
async function asJob(c: Pg, sql: string): Promise<{ rows: Record<string, unknown>[] }> {
  await c.query('BEGIN');
  try {
    await beginAs(c, null, { via: 'job', jobName: 'log_purge' });
    const r = await c.query(sql);
    await c.query('COMMIT');
    return r;
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  }
}

describe('migration 5085: audit_log retention', () => {
  it('a bare session is refused by the retention reader and the purge', async () => {
    await expect(db.query('SELECT log_retention_json()')).rejects.toThrow(/sign in or job context required/);
    await expect(db.query('SELECT log_purge_audit_log()')).rejects.toThrow(/log_purge job only/);
  });

  it('retention defaults to 365 days and set/get validates the floor', async () => {
    const j = (await asJob(db, 'SELECT log_retention_json() AS j')).rows[0]!.j as { audit_log_days: number };
    expect(j.audit_log_days).toBe(365);

    const adm = await plainAdmin(app, db);
    await db.query('BEGIN');
    const sid = (await db.query('SELECT id FROM user_sessions WHERE user_id = $1 AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 1', [adm.user.id])).rows[0].id as string;
    await beginAs(db, adm.user.id, { sessionId: sid, authMethod: 'local', stepupUntil: new Date(Date.now() + 600_000) });
    const cur = (await db.query('SELECT log_retention_json() AS j')).rows[0].j;
    await db.query('SAVEPOINT floor_check');
    await expect(
      db.query('SELECT log_set_retention($1::int, $2::int, $3::int, $4, $5::int)', [cur.system_log_days, cur.security_log_days, 300, 'below the floor', cur.version]),
    ).rejects.toThrow();
    await db.query('ROLLBACK TO SAVEPOINT floor_check');
    const up = (await db.query('SELECT log_set_retention($1::int, $2::int, $3::int, $4, $5::int) AS j', [cur.system_log_days, cur.security_log_days, 400, 'keep the audit a little longer', cur.version])).rows[0].j;
    expect(up.audit_log_days).toBe(400);
    const back = (await db.query('SELECT log_set_retention($1::int, $2::int, $3::int, $4, $5::int) AS j', [cur.system_log_days, cur.security_log_days, 365, 'back to the default', cur.version + 1])).rows[0].j;
    expect(back.audit_log_days).toBe(365);
    await db.query('COMMIT');
    expect((await db.query(`SELECT 1 FROM audit_log WHERE action IN ('log_retention_set', 'log_retention_reduced') AND entity_id = 'logs.retention'`)).rowCount).toBeGreaterThanOrEqual(2);
  });

  it('the purge archives the expired prefix, deletes it and the chain verifies past it; the reader doors the archive', async () => {
    await ageExisting();
    const oldId = await oldRow(400, 'retention_old');
    const newId = await oldRow(10, 'retention_new');

    const n = Number((await asJob(db, 'SELECT log_purge_audit_log() AS n')).rows[0]!.n);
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

  it('exports the archived prefix as CSV; admin-only, requester-only download, audited (migration 5086)', async () => {
    await ageExisting();
    await oldRow(390, 'retention_export_old');
    await oldRow(10, 'retention_export_new');
    await asJob(db, 'SELECT log_purge_audit_log() AS n');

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
});
