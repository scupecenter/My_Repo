import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freezeLastMonth } from '../src/contractors/company-score-freeze.job';
import { DbService } from '../src/db/db.service';
import { applyContext, jobContext } from '../src/common/context';
import { loggedIn, makeAdmin, startApp, superDb } from './helpers';

/** K7b (migration 1600): the month-end freeze runs in the job context only, once, with the score the screens show. */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

const previousMonth = async () => (await db.query(`SELECT (date_trunc('month', CURRENT_DATE) - interval '1 month')::date::text AS p`)).rows[0].p as string;

/** Runs `fn` inside a transaction that carries the given job context settings, then rolls back. */
async function inContext<T>(via: string, job: string, fn: () => Promise<T>): Promise<T> {
  await db.query('BEGIN');
  try {
    await db.query(`SELECT set_config('app.via', $1, true), set_config('app.job_name', $2, true)`, [via, job]);
    return await fn();
  } finally {
    await db.query('ROLLBACK');
  }
}

describe('company score job functions', () => {
  it('refuse every context except the company_score_freeze job', async () => {
    const p = await previousMonth();
    for (const [via, job] of [['api', ''], ['job', 'daily'], ['job', '']] as const) {
      await expect(inContext(via, job, () => db.query('SELECT company_score_job_inputs($1::date)', [p]))).rejects.toThrow(/only the company score freeze job/);
      await expect(inContext(via, job, () => db.query('SELECT company_score_job_counts()'))).rejects.toThrow(/only the company score freeze job/);
      await expect(inContext(via, job, () => db.query(`SELECT company_score_freeze_job($1::date, '[]'::jsonb)`, [p]))).rejects.toThrow(/only the company score freeze job/);
    }
  });

  it('answers on a real signed session of the job and refuses a signed session of another job or of the API', async () => {
    const dbs = app.get(DbService);
    const counts = (ctx: Parameters<typeof applyContext>[1]) => dbs.client.$transaction(async (tx) => {
      await applyContext(tx, ctx);
      return tx.$queryRaw<{ j: unknown }[]>`SELECT company_score_job_counts() AS j`;
    });
    expect((await counts(jobContext('company_score_freeze')))[0]!.j).toBeTruthy();
    await expect(counts(jobContext('daily'))).rejects.toThrow(/only the company score freeze job/);
    await expect(counts({ ip: null, userAgent: null, requestId: null, via: 'api', jobName: 'company_score_freeze' })).rejects.toThrow(/only the company score freeze job/);
  });

  it('the job reads aggregates per company, not rows, and the writer takes only the month that just ended', async () => {
    const p = await previousMonth();
    await db.query(`INSERT INTO external_parties (name, type) VALUES ('K7b Shape Co', 'cw_contractor')`);
    await inContext('job', 'company_score_freeze', async () => {
      const r = (await db.query('SELECT company_score_job_inputs($1::date) AS j', [p])).rows[0].j;
      if (r.frozen) return; // another test file froze this month for some company: the function answers only that
      expect(Object.keys(r).sort()).toEqual(['counts', 'frozen', 'perf', 'period', 'po', 'sites', 'thresholds']);
      expect(r.perf.find((x: { name: string }) => x.name === 'K7b Shape Co')).toMatchObject({ issues_total: 0, snags_total: 0, quality_total: 0 });
      for (const s of r.sites) expect(Object.keys(s).sort()).toEqual(['access', 'assigned', 'late_days', 'late_tasks', 'party_id', 'site_id', 'start', 'tasks']);
      await expect(db.query(`SELECT company_score_freeze_job('2020-01-01'::date, '[]'::jsonb)`)).rejects.toThrow(/month that has just ended/);
    });
  });
});

describe('automatic freeze', () => {
  it('freezes the month that ended once, with the score the company page shows, and a second run writes nothing', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const p = await previousMonth();
    const co = await db.query(`INSERT INTO external_parties (name, type) VALUES ('K7b Auto Co', 'cw_contractor') RETURNING id`);
    const id = co.rows[0].id as string;
    // clean slate for the month: other test files may have frozen it
    await db.query('DELETE FROM company_score_history WHERE period = $1::date', [p]);
    try {
      const dbs = app.get(DbService);
      const run = () => dbs.client.$transaction(async (tx) => {
        await applyContext(tx, jobContext('company_score_freeze'));
        return freezeLastMonth((sql) => tx.$queryRaw(sql));
      });
      const first = await run();
      expect(first).toBeGreaterThanOrEqual(1);
      const mine = await db.query('SELECT count(*)::int AS n, max(total) AS total, max(frozen_by::text) AS by FROM company_score_history WHERE party_id = $1 AND period = $2::date', [id, p]);
      expect(mine.rows[0].n).toBe(1);
      expect(mine.rows[0].by).toBeNull(); // the job has no person
      const live = await api.call('get', `/companies/${id}/score`);
      expect(live.status).toBe(200);
      expect(mine.rows[0].total).toBe(live.body.total);
      expect(await run()).toBe(0);
      const again = await db.query('SELECT count(*)::int AS n FROM company_score_history WHERE party_id = $1 AND period = $2::date', [id, p]);
      expect(again.rows[0].n).toBe(1);
      const audit = await db.query(`SELECT via, job_name FROM audit_log WHERE entity_id = $1 AND via = 'job' ORDER BY at DESC LIMIT 1`, [p.slice(0, 7)]);
      expect(audit.rows[0]).toMatchObject({ via: 'job', job_name: 'company_score_freeze' });
    } finally {
      await db.query('DELETE FROM company_score_history WHERE period = $1::date', [p]);
    }
  });

  it('is listed in the job registry, so a System Admin can switch it off', async () => {
    const r = await db.query(`SELECT cadence, is_active FROM job_registry WHERE code = 'company_score_freeze'`);
    expect(r.rows[0]).toMatchObject({ cadence: 'daily', is_active: true });
  });
});
