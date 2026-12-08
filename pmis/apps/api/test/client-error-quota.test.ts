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
