import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDbCale } from './helpers';

/**
 * Migration 8613 (PR #3395): dash_build_cal reads the weekend once and joins the holidays, instead of one cal_is_workday call per day (the speed-up of
 * GET /dashboard/export). The table it builds must be exactly what the engine says, day by day, and its running working-day count the same. Everything
 * runs in one repeatable-read transaction that is rolled back (a test holiday is added inside it), so it changes nothing in the shared database.
 */
let db: PgClient;
beforeAll(async () => {
  db = await superDbCale();
});
afterAll(async () => {
  await db.end();
});

describe('dash_build_cal (8613)', () => {
  it('flags every day exactly as cal_is_workday does and keeps the running working-day count', async () => {
    await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
    try {
      // A holiday on a weekday of the default calendar (2031-03-05 is a Wednesday) and one on a weekend day (2031-03-07, a Friday).
      await db.query(`INSERT INTO holidays (calendar_id, date, name, kind, tentative) VALUES (cal_default(), DATE '2031-03-05', '8613 test holiday', 'national', false), (cal_default(), DATE '2031-03-07', '8613 weekend holiday', 'national', false) ON CONFLICT DO NOTHING`);
      await db.query('SELECT dash_build_cal()');
      const shape = await db.query("SELECT count(*)::int AS n, min(d)::text AS first, max(d)::text AS last, count(*) FILTER (WHERE is_wd IS NULL)::int AS nulls FROM _dcal");
      expect(shape.rows[0]).toEqual({ n: 5846, first: '2019-12-31', last: '2036-01-01', nulls: 0 });
      const flags = await db.query('SELECT count(*)::int AS n FROM _dcal WHERE is_wd IS DISTINCT FROM cal_is_workday(d, cal_default())');
      expect(flags.rows[0].n).toBe(0);
      const running = await db.query(`SELECT count(*)::int AS n FROM _dcal c JOIN (
          SELECT g::date AS d, (count(*) FILTER (WHERE cal_is_workday(g::date, cal_default())) OVER (ORDER BY g))::integer AS wd
          FROM generate_series(DATE '2019-12-31', DATE '2036-01-01', interval '1 day') g) r ON r.d = c.d WHERE c.wd IS DISTINCT FROM r.wd`);
      expect(running.rows[0].n).toBe(0);
      const picked = await db.query("SELECT d::text AS d, is_wd FROM _dcal WHERE d IN (DATE '2031-03-04', DATE '2031-03-05', DATE '2031-03-07', DATE '2031-03-08') ORDER BY d");
      expect(picked.rows).toEqual([{ d: '2031-03-04', is_wd: true }, { d: '2031-03-05', is_wd: false }, { d: '2031-03-07', is_wd: false }, { d: '2031-03-08', is_wd: false }]);
    } finally {
      await db.query('ROLLBACK');
    }
  });
});
