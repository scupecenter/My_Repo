import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { plainAdmin } from './wf-helpers';

/**
 * Migration 1844: the Audit Log keeps logs.retention.audit_log_days (default and floor 365). The nightly purge archives the expired
 * prefix into audit_log_archive in the same transaction, then deletes it and bumps purged_through, and the chain verifies past the
 * purge. The archive is append-only, definer-written, and read by a System Admin through audit_archive_read.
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
  it('retention defaults to 365 days and set/get validates the floor', async () => {
    const j = (await db.query('SELECT log_retention_json() AS j')).rows[0].j;
    expect(j.audit_log_days).toBe(365);

    const adm = await plainAdmin(app, db);
    await beginAs(db, adm.user.id, { stepupUntil: new Date(Date.now() + 600_000) });
    const cur = (await db.query('SELECT log_retention_json() AS j')).rows[0].j;
    await expect(
      db.query('SELECT log_set_retention($1::int, $2::int, $3::int, $4, $5::int)', [cur.system_log_days, cur.security_log_days, 300, 'below the floor', cur.version]),
    ).rejects.toThrow();
    const up = (await db.query('SELECT log_set_retention($1::int, $2::int, $3::int, $4, $5::int) AS j', [cur.system_log_days, cur.security_log_days, 400, 'keep the audit a little longer', cur.version])).rows[0].j;
    expect(up.audit_log_days).toBe(400);
    const back = (await db.query('SELECT log_set_retention($1::int, $2::int, $3::int, $4, $5::int) AS j', [cur.system_log_days, cur.security_log_days, 365, 'back to the default', cur.version + 1])).rows[0].j;
    expect(back.audit_log_days).toBe(365);
    expect((await db.query(`SELECT 1 FROM audit_log WHERE action IN ('log_retention_set', 'log_retention_reduced') AND entity_id = 'logs.retention'`)).rowCount).toBeGreaterThanOrEqual(2);
  });

  it('the purge archives the expired prefix, deletes it and the chain verifies past it; the reader doors the archive', async () => {
    const oldId = await oldRow(400, 'retention_old');
    const newId = await oldRow(10, 'retention_new');

    const n = Number((await db.query('SELECT log_purge_audit_log() AS n')).rows[0].n);
    expect(n).toBeGreaterThanOrEqual(1);
    expect((await db.query('SELECT 1 FROM audit_log WHERE id = $1', [oldId])).rowCount).toBe(0);
    expect((await db.query('SELECT 1 FROM audit_log_archive WHERE id = $1', [oldId])).rowCount).toBe(1);
    expect((await db.query('SELECT 1 FROM audit_log WHERE id = $1', [newId])).rowCount).toBe(1);
    expect((await db.query(`SELECT 1 FROM audit_log WHERE action = 'audit_log.purge'`)).rowCount).toBeGreaterThanOrEqual(1);

    // the archive is append-only, even for the owner
    await expect(db.query('DELETE FROM audit_log_archive WHERE id = $1', [oldId])).rejects.toThrow(/append-only/);

    // the chain verifies past the purge (System Admin)
    const adm = await plainAdmin(app, db, false);
    await beginAs(db, adm.user.id);
    const v = (await db.query(`SELECT log_verify_chain('audit', NULL, NULL) AS v`)).rows[0].v;
    expect(v.status).toBe('ok');
    expect(Number(v.purged_through)).toBeGreaterThanOrEqual(1);

    // the reader serves the System Admin and refuses anyone without a context
    const rows = await db.query(`SELECT * FROM audit_archive_read('{"no_audit": true}'::jsonb, 100)`);
    expect(rows.rows.some((r) => Number(r.id) === oldId)).toBe(true);
    await beginAs(db, null);
    await expect(db.query(`SELECT * FROM audit_archive_read('{}'::jsonb, 10)`)).rejects.toThrow(/System Admin/);
  });
});
