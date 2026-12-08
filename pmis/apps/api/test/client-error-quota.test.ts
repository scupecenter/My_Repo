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
