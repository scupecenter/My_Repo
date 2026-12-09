import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, loggedIn, makeUser, startApp, superDb } from './helpers';
import { LogsService } from '../src/logs/logs.service';
import { plainAdmin } from './wf-helpers';
import { sha256Hex } from '../src/auth/session.service';

/**
 * Migration 1844: the Audit Log is never purged by default (logs.retention.audit_log_days null); an admin may set a retention of
 * 365-3650 days. The nightly purge archives the expired prefix into audit_log_archive in the same transaction, then deletes it and
 * bumps purged_through, and the chain verifies past the purge. The archive is append-only, definer-written, and read by a System
 * Admin through audit_archive_read.
 */
let app: NestExpressApplication;
let db: Pg;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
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
  it('grants on audit_log_archive: SELECT, UPDATE to the one reset-owner role only, nothing to the app role', async () => {
    const g = (await db.query(
      `SELECT grantee, privilege_type FROM information_schema.role_table_grants WHERE table_schema = 'public' AND table_name = 'audit_log_archive' ORDER BY grantee, privilege_type`)).rows as { grantee: string; privilege_type: string }[];
    const of = (role: string) => g.filter((r) => r.grantee === role).map((r) => r.privilege_type);
    expect(of('pmis_reset_owner')).toEqual(['SELECT', 'UPDATE']);
    expect(of('pmis_app')).toEqual([]);

    // the doors of 1844 are owned by sham_definer after the 9403 sweep (1844 runs before the sham roles exist, so it
    // names pmis_definer; the sweep re-owns), with PUBLIC locked out; the app role reaches only the doors it calls
    const fns = (await db.query(
      `SELECT p.proname, r.rolname AS owner, p.proacl::text AS acl FROM pg_proc p JOIN pg_roles r ON r.oid = p.proowner
       WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('log_purge_audit_log', 'audit_archive_read', 'log_retention_json', 'log_set_retention') ORDER BY p.proname`)).rows as { proname: string; owner: string; acl: string | null }[];
    expect(fns.map((f) => f.proname)).toEqual(['audit_archive_read', 'log_purge_audit_log', 'log_retention_json', 'log_set_retention']);
    for (const f of fns) {
      expect(f.owner).toBe('sham_definer');
      expect(f.acl).not.toBeNull(); // NULL would be the PUBLIC default EXECUTE
      expect(f.acl).not.toMatch(/(^|\{)=X\//); // no PUBLIC EXECUTE grant
      expect(f.acl).toContain('pmis_app=X/'); // the API and the nightly job call these as pmis_app
    }
  });

  it('retention defaults to never (null), set/get validates the floor, and null is accepted back', async () => {
    // the reader door (1844): without the signed actor context the retention is not readable
    await expect(db.query('SELECT log_retention_json()')).rejects.toThrow('admin.settings view required');

    const adm = await plainAdmin(app, db);
    // log_set_retention checks the step-up on the session row (1844): hand the context the session the step-up created
    const sessionId = (await db.query('SELECT id FROM user_sessions WHERE token_hash = $1', [sha256Hex(adm.api.token!)])).rows[0]!.id as string;
    // the context is transaction-scoped (0069): beginAs and the guarded calls share one transaction, and the refused
    // change rides a savepoint so the transaction survives it
    await db.query('BEGIN');
    await beginAs(db, adm.user.id, { sessionId, stepupUntil: new Date(Date.now() + 600_000) });
    const cur = (await db.query('SELECT log_retention_json() AS j')).rows[0].j;
    expect(cur.audit_log_days).toBeNull();
    await db.query('SAVEPOINT below_floor');
    await expect(
      db.query('SELECT log_set_retention($1::int, $2::int, $3::int, $4, $5::int)', [cur.system_log_days, cur.security_log_days, 300, 'below the floor', cur.version]),
    ).rejects.toThrow();
    await db.query('ROLLBACK TO SAVEPOINT below_floor');
    // never -> a set value is a reduction (the step-up above covers it), a set value -> never is not
    const up = (await db.query('SELECT log_set_retention($1::int, $2::int, $3::int, $4, $5::int) AS j', [cur.system_log_days, cur.security_log_days, 400, 'keep the audit a little longer', cur.version])).rows[0].j;
    expect(up.audit_log_days).toBe(400);
    const back = (await db.query('SELECT log_set_retention($1::int, $2::int, $3::int, $4, $5::int) AS j', [cur.system_log_days, cur.security_log_days, null, 'back to never purged', cur.version + 1])).rows[0].j;
    expect(back.audit_log_days).toBeNull();
    // leave a set value for the purge test below (never -> 365 is a reduction, still covered by the step-up)
    const set365 = (await db.query('SELECT log_set_retention($1::int, $2::int, $3::int, $4, $5::int) AS j', [cur.system_log_days, cur.security_log_days, 365, 'audit retention 365 for the purge test', cur.version + 2])).rows[0].j;
    expect(set365.audit_log_days).toBe(365);
    expect((await db.query(`SELECT 1 FROM audit_log WHERE action IN ('log_retention_set', 'log_retention_reduced') AND entity_id = 'logs.retention'`)).rowCount).toBeGreaterThanOrEqual(3);
    await db.query('COMMIT');
  });

  it('the purge follows the chain prefix: an old row behind fresh rows stays; the archive doors hold', async () => {
    const oldId = await oldRow(400, 'retention_old');
    const newId = await oldRow(10, 'retention_new');

    // The expired prefix is a prefix of the hash chain (the security-log precedent, 0045): the purge stops at the first
    // row still inside the retention. The migration rows are fresh and sit before both test rows in the chain, so the
    // prefix is empty and nothing is purged — the purge never skips a fresh row to reach an old one. (A freshly
    // migrated database cannot stage the happy path: every unpurged row would have to be expired.)
    // the default never purges: with audit_log_days null the door short-circuits before touching the chain
    await db.query(`UPDATE settings SET value = value - 'audit_log_days', updated_at = now() WHERE key = 'logs.retention'`);
    await db.query('BEGIN');
    await beginAs(db, null, { via: 'job', jobName: 'log_purge' });
    expect(Number((await db.query('SELECT log_purge_audit_log() AS n')).rows[0].n)).toBe(0);
    await db.query('COMMIT');
    // restore the 365 the previous test set for the chain-prefix check
    await db.query(`UPDATE settings SET value = jsonb_set(value, '{audit_log_days}', '365'), updated_at = now() WHERE key = 'logs.retention'`);

    const before = (await db.query(`SELECT purged_through FROM log_chain_heads WHERE log = 'audit'`)).rows[0].purged_through;
    // the door opens only for the signed log_purge job context (0069 app_begin, job_name log_purge)
    await db.query('BEGIN');
    await beginAs(db, null, { via: 'job', jobName: 'log_purge' });
    const n = Number((await db.query('SELECT log_purge_audit_log() AS n')).rows[0].n);
    await db.query('COMMIT');
    expect(n).toBe(0);
    expect((await db.query(`SELECT purged_through FROM log_chain_heads WHERE log = 'audit'`)).rows[0].purged_through).toBe(before);
    expect((await db.query('SELECT 1 FROM audit_log WHERE id = $1', [oldId])).rowCount).toBe(1);
    expect((await db.query('SELECT 1 FROM audit_log WHERE id = $1', [newId])).rowCount).toBe(1);

    // a fixture row stands in for a purged one (the reader and export tests below use the same door)
    await db.query(`INSERT INTO audit_log_archive (id, "at", action, entity_type, entity_id, reason) VALUES ($1, now() - interval '400 days', 'retention_old', 'test', 'ret-retention_old', 'retention test')`, [oldId]);

    // the archive is append-only, even for the owner
    await expect(db.query('DELETE FROM audit_log_archive WHERE id = $1', [oldId])).rejects.toThrow(/append-only/);

    // the chain still verifies (System Admin, one transaction for the context and the guarded calls)
    const adm = await plainAdmin(app, db, false);
    await db.query('BEGIN');
    await beginAs(db, adm.user.id);
    const v = (await db.query(`SELECT log_verify_chain('audit', NULL, NULL) AS v`)).rows[0].v;
    expect(v.status).toBe('ok');
    // the reader serves the System Admin
    const rows = await db.query(`SELECT * FROM audit_archive_read('{"no_audit": true}'::jsonb, 100)`);
    expect(rows.rows.some((r) => Number(r.id) === oldId)).toBe(true);
    await db.query('COMMIT');

    // and refuses anyone without an admin context
    await db.query('BEGIN');
    await beginAs(db, null);
    await expect(db.query(`SELECT * FROM audit_archive_read('{}'::jsonb, 10)`)).rejects.toThrow(/System Admin/);
    await db.query('ROLLBACK');
  });

  it('refuses every caller that is not the signed log_purge job', async () => {
    // no app_begin on this connection: the verified job context is absent, so the door refuses (1844)
    await expect(db.query('SELECT log_purge_audit_log()')).rejects.toMatchObject({ code: 'P0001' });
  });

  it('exports the archived prefix as CSV; admin-only, requester-only download, audited (migration 1845)', async () => {
    // a fixture row stands in for a purged one (the purge cannot stage an expired prefix on a freshly migrated database)
    await db.query(`INSERT INTO audit_log_archive (id, "at", action, entity_type, entity_id, reason) VALUES (nextval('audit_log_id_seq'), now() - interval '390 days', 'retention_export_old', 'test', 'ret-retention_export_old', 'retention test')`);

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
