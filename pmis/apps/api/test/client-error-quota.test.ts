import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeUser, superDb } from './helpers';

/**
 * #3422 (P-L17, migration 9126): the client_error_report door accepts at most 60 reports per user per day, which
 * bounds the System Log alert lines one signed-in user can raise. A call with no actor is refused.
 */
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('client error report door (9126)', () => {
  it('accepts 60 reports a day per user, then refuses the 61st; no actor is refused', async () => {
    const u = await makeUser(db, { status: 'active' });
    await db.query('BEGIN');
    try {
      await beginAs(db, u.id);
      let accepted = 0;
      for (let i = 0; i < 60; i++) {
        const r = await db.query(`SELECT client_error_report($1, '/quota', NULL) AS j`, [`quota test ${i}`]);
        if ((r.rows[0].j as { accepted: boolean }).accepted) accepted++;
      }
      expect(accepted).toBe(60);
      const over = await db.query(`SELECT client_error_report('quota test over', '/quota', NULL) AS j`);
      expect((over.rows[0].j as { accepted: boolean }).accepted).toBe(false);
    } finally {
      await db.query('ROLLBACK');
    }
    await db.query('BEGIN');
    try {
      await beginAs(db, null);
      await expect(db.query(`SELECT client_error_report('x', '/quota', NULL)`)).rejects.toMatchObject({ code: '42501' });
    } finally {
      await db.query('ROLLBACK');
    }
    // 9113: the settings reader refuses a call with no actor too
    await db.query('BEGIN');
    try {
      await beginAs(db, null);
      await expect(db.query(`SELECT client_error_settings_json()`)).rejects.toMatchObject({ code: '42501' });
    } finally {
      await db.query('ROLLBACK');
    }
  });
});

describe('client error alert log text (9337)', () => {
  it('writes a fixed log line and keeps the reported text only in the detail, flagged untrusted and cut to 120', async () => {
    const u = await makeUser(db, { status: 'active' });
    await db.query('BEGIN');
    try {
      await beginAs(db, u.id);
      const evil = 'FAKE SECURITY NOTICE\n' + 'x'.repeat(300);
      let raised = false;
      for (let i = 0; i < 20 && !raised; i++) {
        const r = await db.query(`SELECT client_error_report($1, '/log-text', NULL) AS j`, [evil]);
        raised = (r.rows[0].j as { alert_raised: boolean }).alert_raised;
      }
      expect(raised).toBe(true);
      const l = await db.query(
        `SELECT message, context AS detail FROM system_log WHERE source = 'client_error_alert' AND context ->> 'route' = '/log-text' ORDER BY id DESC LIMIT 1`,
      );
      expect(l.rows[0].message).toBe('Client error alert');
      expect(l.rows[0].detail.untrusted_client_text).toBe(true);
      expect(l.rows[0].detail.client_message.length).toBeLessThanOrEqual(120);
      expect(l.rows[0].detail.client_message).not.toMatch(/[\n\r]/);
    } finally {
      await db.query('ROLLBACK');
    }
  });
});

describe('client error redaction and purge (9337)', () => {
  it('redacts emails and tokens before storing, and the purge removes only rows past the retention', async () => {
    const u = await makeUser(db, { status: 'active' });
    await db.query('BEGIN');
    try {
      await beginAs(db, u.id);
      const secret = 'a'.repeat(40);
      await db.query(`SELECT client_error_report($1, '/redact', $2)`, [
        `failed for bob@example.com with Bearer abc.def-123 and token=${secret}`,
        `at https://x/y?token=${secret} eyJhbGciOi.eyJzdWIiOi.sig123`,
      ]);
      const r = await db.query(`SELECT message, stack FROM client_error_reports WHERE route = '/redact' ORDER BY at DESC LIMIT 1`);
      expect(r.rows[0].message).not.toMatch(/bob@example\.com|abc\.def-123|a{32}/);
      expect(r.rows[0].message).toContain('[email]');
      expect(r.rows[0].stack).not.toMatch(/a{32}|eyJhbGciOi/);
      await db.query(`UPDATE client_error_reports SET at = now() - interval '2 years' WHERE route = '/redact'`);
      await db.query(`INSERT INTO client_error_reports (user_id, fingerprint, message, route, stack) VALUES ($1, 'keep', 'recent', '/keep', '')`, [u.id]);
      // 9364: the purge door refuses a signed-in session; only a job context may run it
      await db.query('SAVEPOINT direct_purge');
      await expect(db.query(`SELECT client_error_purge() AS n`)).rejects.toMatchObject({ code: '42501' });
      await db.query('ROLLBACK TO SAVEPOINT direct_purge');
      // 9367: a job context with another job's name is refused too (42501)
      await beginAs(db, null, { via: 'job', jobName: 'log_purge' });
      await db.query('SAVEPOINT other_job');
      await expect(db.query(`SELECT client_error_purge() AS n`)).rejects.toMatchObject({ code: '42501' });
      await db.query('ROLLBACK TO SAVEPOINT other_job');
      await beginAs(db, null, { via: 'job', jobName: 'client_error_purge' });
      const p = await db.query(`SELECT client_error_purge() AS n`);
      expect(Number(p.rows[0].n)).toBeGreaterThanOrEqual(1);
      const left = await db.query(`SELECT route FROM client_error_reports WHERE route IN ('/redact', '/keep')`);
      expect(left.rows.map((x: { route: string }) => x.route)).toEqual(['/keep']);
    } finally {
      await db.query('ROLLBACK');
    }
  });
});
