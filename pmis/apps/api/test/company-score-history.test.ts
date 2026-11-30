import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { monthStart, withTrend, type HistoryRow } from '../src/contractors/company-score.history';
import { JobsService } from '../src/jobs/jobs.service';
import { loggedIn, makeAdmin, startApp, superDb } from './helpers';
import { actor } from './wf-helpers';

/** K7 (migration 1181): a month of scores is frozen once, never changed, and read back with its trend. */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

const row = (period: string, total: number | null): HistoryRow => ({ party_id: 'p', name: 'A', period, total, base: total, rank: 1, rank_of: 1, factors: [], adjustment: null, frozen_at: '' });

describe('history helpers', () => {
  it('the trend is the change against the month before, newest first', () => {
    const t = withTrend([row('2026-09', 60), row('2026-11', 55), row('2026-10', 70)]);
    expect(t.map((r) => r.period)).toEqual(['2026-11', '2026-10', '2026-09']);
    expect(t[0]).toMatchObject({ change: -15, direction: 'down', previous_period: '2026-10' });
    expect(t[1]).toMatchObject({ change: 10, direction: 'up' });
    expect(t[2]).toMatchObject({ change: null, direction: 'none', previous_period: null });
  });
  it('flat, and none when a month has no total', () => {
    expect(withTrend([row('2026-10', 50), row('2026-11', 50)])[0]!.direction).toBe('flat');
    expect(withTrend([row('2026-10', null), row('2026-11', 50)])[0]!.direction).toBe('none');
  });
  it('monthStart accepts only YYYY-MM', () => {
    expect(monthStart('2026-11')).toBe('2026-11-01');
    expect(monthStart('2026-13')).toBeNull();
    expect(monthStart('2026-11-01')).toBeNull();
  });
});

describe('company score history API', () => {
  it('a caller without the contractors view is refused', async () => {
    const a = await actor(app, db, { grants: [['sites', 'view']] });
    expect((await a.api.call('get', '/reports/company-score/history?period=2026-10')).status).toBe(403);
  });

  it('freeze needs a reason and a valid month, writes once per company and month, and the rows cannot change', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const p = await db.query(`INSERT INTO external_parties (name, type) VALUES ('K7 Test Co', 'cw_contractor') RETURNING id`);
    const id = p.rows[0].id;
    expect((await api.call('post', '/reports/company-score/freeze', { period: '2026-13', reason: 'test k7' })).status).toBe(422);
    expect((await api.call('post', '/reports/company-score/freeze', { period: '2026-10', reason: 'x' })).status).toBe(422);
    expect((await api.call('post', '/reports/company-score/freeze', { period: '2999-01', reason: 'test future' })).status).toBe(422);
    const first = await api.call('post', '/reports/company-score/freeze', { period: '2026-10', reason: 'test k7 first' });
    expect(first.status).toBe(200);
    expect(first.body.written).toBeGreaterThanOrEqual(1);
    const again = await api.call('post', '/reports/company-score/freeze', { period: '2026-10', reason: 'test k7 again' });
    expect(again.body.written).toBe(0);
    const h = await api.call('get', `/companies/${id}/score/history`);
    expect(h.status).toBe(200);
    expect(h.body.items.map((r: { period: string }) => r.period)).toContain('2026-10');
    const m = await api.call('get', '/reports/company-score/history?period=2026-10');
    expect(m.status).toBe(200);
    expect(m.body.items.some((r: { party_id: string }) => r.party_id === id)).toBe(true);
    expect((await api.call('get', '/reports/company-score/history?period=bad')).status).toBe(400);
    await expect(db.query(`SET ROLE pmis_app; UPDATE company_score_history SET total = 1`)).rejects.toThrow();
    await db.query('RESET ROLE');
    const au = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'company_score_freeze'`);
    expect(au.rows[0].n).toBeGreaterThanOrEqual(1);
  });
});

describe('month-end freeze by the daily job', () => {
  it('the job freezes the month that just ended once, and the job function refuses any other caller', async () => {
    const p = await db.query(`INSERT INTO external_parties (name, type) VALUES ('K7 Job Co', 'cw_contractor') RETURNING id`);
    const id = p.rows[0].id;
    const prev = (await db.query<{ d: string }>(`SELECT to_char(date_trunc('month', now() AT TIME ZONE 'Africa/Tripoli') - interval '1 month', 'YYYY-MM-DD') AS d`)).rows[0]!.d;
    await db.query('DELETE FROM company_score_history WHERE period = $1::date', [prev]);   // a manual freeze of the same month by another test must not hide the job
    const first = await app.get(JobsService).runOnce();
    expect(first).not.toBeNull();
    expect(first!.scoreFrozen ?? 0).toBeGreaterThanOrEqual(1);
    const rows = await db.query('SELECT count(*)::int AS n FROM company_score_history WHERE period = $1::date AND party_id = $2', [prev, id]);
    expect(rows.rows[0].n).toBe(1);
    const second = await app.get(JobsService).runOnce();
    expect(second?.scoreFrozen).toBeUndefined();
    const after = await db.query('SELECT count(*)::int AS n FROM company_score_history WHERE period = $1::date AND party_id = $2', [prev, id]);
    expect(after.rows[0].n).toBe(1);
    await expect(db.query(`SET ROLE pmis_app; SELECT company_score_freeze_job('2026-01-01'::date, '[]'::jsonb)`)).rejects.toThrow();
    await db.query('RESET ROLE');
  });
});
