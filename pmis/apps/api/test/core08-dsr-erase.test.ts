import { randomBytes } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { type Actor, plainAdmin } from './wf-helpers';

/** CORE-08: erase really erases; second-person approval; failure stays running. */
let app: NestExpressApplication; let db: PgClient; let admin: Actor; let other: Actor;
beforeAll(async () => { app = await startApp(); db = await superDb(); admin = await plainAdmin(app, db); other = await plainAdmin(app, db); });
afterAll(async () => { await db.end(); await app.close(); });
async function inTx<T>(run: () => Promise<T>): Promise<T> {
  await db.query('BEGIN');
  try { return await run(); } finally { await db.query('ROLLBACK'); }
}

async function expectRefused(run: () => Promise<unknown>, re: RegExp) {
  await db.query('SAVEPOINT refused');
  await db.query('SET LOCAL ROLE sham_app');
  await expect(run()).rejects.toThrow(re);
  await db.query('ROLLBACK TO SAVEPOINT refused');
  await db.query('RESET ROLE');
}
async function asApp<T>(run: () => Promise<T>): Promise<T> {
  await db.query('SET LOCAL ROLE sham_app');
  try { return await run(); } finally { await db.query('RESET ROLE'); }
}

describe('CORE-08 dsr erase', () => {
  it('open -> approved (second person) -> execute erases the old email everywhere mapped', async () => {
    await inTx(async () => {
      const email = `dsr-${randomBytes(4).toString('hex')}@example.test`;
      const uid = (await db.query(
        `INSERT INTO users (email, display_name) VALUES ($1,'Dsr Subject') RETURNING id`, [email])).rows[0].id;
      await beginAs(db, admin.user.id, {});
      const req = await asApp(async () => (await db.query(`SELECT dsr_create($1::uuid,$2::text,'erase','core08 test') AS r`, [uid, email])).rows[0].r);
      await expectRefused(() => db.query(`SELECT dsr_transition($1::uuid,'approved',$2::uuid,NULL,NULL)`, [req.id, admin.user.id]), /second person/);
      await expectRefused(() => db.query(`SELECT dsr_execute($1::uuid)`, [req.id]), /approved/);
      await beginAs(db, other.user.id, {});
      await asApp(() => db.query(`SELECT dsr_transition($1::uuid,'approved',$2::uuid,NULL,NULL)`, [req.id, other.user.id]));
      const done = await asApp(async () => (await db.query(`SELECT dsr_execute($1::uuid) AS r`, [req.id])).rows[0].r);
      expect(done.state).toBe('done');
      expect(done.result.counts['users.email'].rows).toBe(1);
      expect(done.result.pseudonym).toMatch(/@erased\.invalid$/);
      const left = (await db.query(`SELECT count(*)::int AS n FROM users WHERE email=$1`, [email])).rows[0].n;
      expect(left).toBe(0);
      const row = (await db.query(`SELECT email, display_name FROM users WHERE id=$1`, [uid])).rows[0];
      expect(row.email).toMatch(/@erased\.invalid$/);
      expect(row.display_name).toBe('Anonymised subject');
    });
  });
  it('direct done transition is refused; access export job completes only via complete door', async () => {
    await inTx(async () => {
      await beginAs(db, admin.user.id, {});
      const req = await asApp(async () => (await db.query(`SELECT dsr_create($1::uuid,''::text,'access','core08 access') AS r`, [admin.user.id])).rows[0].r);
      await beginAs(db, other.user.id, {});
      await asApp(() => db.query(`SELECT dsr_transition($1::uuid,'approved',$2::uuid,NULL,NULL)`, [req.id, other.user.id]));
      await expectRefused(() => db.query(`SELECT dsr_transition($1::uuid,'done',$2::uuid,NULL,NULL)`, [req.id, other.user.id]), /dsr_execute/);
      const begun = await asApp(async () => (await db.query(`SELECT dsr_export_begin($1::uuid) AS r`, [req.id])).rows[0].r);
      expect(begun.job_id).toBeTruthy();
      const jobRow = (await db.query(`SELECT state, attempts FROM privacy_export_jobs WHERE id=$1`, [begun.job_id])).rows[0];
      expect(jobRow.state).toBe('running');
      expect(jobRow.attempts).toBe(1);
      expect(begun.request.state).toBe('running');
      expect(begun.data).toHaveProperty('users.display_name');
      expect(begun.data['users.email']).toBeTruthy();
      expect(begun.data).toHaveProperty('users.email');
      const failed = await asApp(async () => (await db.query(`SELECT dsr_export_fail($1::uuid,'disk full') AS r`, [begun.job_id])).rows[0].r);
      expect(failed.state).toBe('running');
      expect(failed.error).toContain('disk full');
    });
  });
});
