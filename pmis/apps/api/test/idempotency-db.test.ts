import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IdempotencyService } from '../src/common/idempotency.service';
import { DbService } from '../src/db/db.service';
import { applyLimits, limit, resetLimits } from '../src/common/ops-limits';
import { startApp, superDb } from './helpers';

// 9514: the write doors refuse a session without the signed idempotency job context; run the direct call as that job, then clear it.
const jobQuery = async (db: PgClient, sql: string, params?: unknown[]) => {
  await db.query(`SELECT set_config('app.job_name', 'idempotency', false)`);
  try {
    return await db.query(sql, params);
  } finally {
    await db.query(`SELECT set_config('app.job_name', '', false)`);
  }
};

/** The Idempotency-Key store lives in PostgreSQL (migration 1405): a restart or a second process sees the same entries. */
let app: NestExpressApplication;
let idem: IdempotencyService;
let db: DbService;
let sdb: PgClient;
const TAG = `${Date.now()}`;
const user = '00000000-0000-4000-8000-000000000001';
beforeAll(async () => {
  app = await startApp();
  idem = app.get(IdempotencyService);
  db = app.get(DbService);
  sdb = await superDb();
});
afterAll(async () => {
  resetLimits();
  await sdb.query(`DELETE FROM idempotency_keys WHERE id LIKE $1`, [`${user}|%`]);
  await sdb.end();
  await app.close();
});

describe('Idempotency-Key in the database', () => {
  it('returns the first answer for a replay and runs the work once', async () => {
    let runs = 0;
    const fn = async () => { runs++; return { n: runs, at: 'x' }; };
    const a = await idem.run(user, 'op', `replay-${TAG}`, { a: 1 }, fn);
    const b = await idem.run(user, 'op', `replay-${TAG}`, { a: 1 }, fn);
    expect(runs).toBe(1);
    expect(b).toEqual(a);
  });

  it('refuses the same key with another body (422) and keeps keys apart per user and operation', async () => {
    await idem.run(user, 'op', `body-${TAG}`, { a: 1 }, async () => 1);
    await expect(idem.run(user, 'op', `body-${TAG}`, { a: 2 }, async () => 2)).rejects.toMatchObject({ status: 422 });
    expect(await idem.run(user, 'other-op', `body-${TAG}`, { a: 2 }, async () => 3)).toBe(3);
  });

  it('does not remember a failed request', async () => {
    await expect(idem.run(user, 'op', `fail-${TAG}`, null, async () => { throw new Error('boom'); })).rejects.toThrow('boom');
    expect(await idem.run(user, 'op', `fail-${TAG}`, null, async () => 'ok')).toBe('ok');
  });

  it('survives a restart: a second service on the same database replays the first one\'s answer', async () => {
    await idem.run(user, 'op', `restart-${TAG}`, 1, async () => ({ v: 'first' }));
    const again = new IdempotencyService(db);
    let ran = false;
    expect(await again.run(user, 'op', `restart-${TAG}`, 1, async () => { ran = true; return { v: 'second' }; })).toEqual({ v: 'first' });
    expect(ran).toBe(false);
  });

  it('makes a parallel replay wait for the first request and return its answer', async () => {
    let runs = 0;
    const slow = async () => { runs++; await new Promise((r) => setTimeout(r, 400)); return 'slow-result'; };
    const [a, b] = await Promise.all([idem.run(user, 'op', `par-${TAG}`, 1, slow), idem.run(user, 'op', `par-${TAG}`, 1, slow)]);
    expect(runs).toBe(1);
    expect([a, b]).toEqual(['slow-result', 'slow-result']);
  });

  it('rejects a malformed key and ignores a missing key', async () => {
    await expect(idem.run(user, 'op', 'short', 1, async () => 1)).rejects.toMatchObject({ status: 422 });
    let runs = 0;
    await idem.run(user, 'op', undefined, 1, async () => ++runs);
    await idem.run(user, 'op', undefined, 1, async () => ++runs);
    expect(runs).toBe(2);
  });

  it('forgets a key after the retention time (Settings > Security > Limits), and the retention default is 24 hours', async () => {
    expect(limit('idempotency.retention_hours')).toBe(24);
    const key = `old-${TAG}`;
    await idem.run(user, 'op', key, 1, async () => 'first');
    await sdb.query(`UPDATE idempotency_keys SET at_ms = $2 WHERE id = $1`, [`${user}|op|${key}`, Date.now() - 2 * 60 * 60 * 1000]);
    expect(await idem.run(user, 'op', key, 1, async () => 'second')).toBe('first'); // two hours old, still inside 24 hours
    applyLimits({ 'idempotency.retention_hours': 1 }, ['idempotency.retention_hours']);
    expect(await idem.run(user, 'op', key, 1, async () => 'third')).toBe('third'); // two hours old, outside one hour
    resetLimits();
  });

  it('is reachable only through the five doors: row security forced, no table right for the application role, EXECUTE only on the doors', async () => {
    const t = await sdb.query(`SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = 'idempotency_keys'`);
    expect(t.rows[0]).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
    const app_ = await sdb.query(`SELECT rolname FROM pg_roles WHERE rolname = 'sham_app'`);
    if (app_.rows.length === 1) {
      const priv = await sdb.query(`SELECT has_table_privilege('sham_app', 'idempotency_keys', 'SELECT') AS s, has_table_privilege('sham_app', 'idempotency_keys', 'INSERT') AS i,
        has_table_privilege('sham_app', 'idempotency_keys', 'DELETE') AS d`);
      expect(priv.rows[0]).toEqual({ s: false, i: false, d: false });
      for (const f of ['idem_begin(text,text,bigint,bigint,bigint)', 'idem_get(text,text)', 'idem_finish(text,jsonb)', 'idem_release(text)', 'idem_sweep(bigint,bigint,bigint,integer)']) {
        expect((await sdb.query(`SELECT has_function_privilege('sham_app', $1, 'EXECUTE') AS x`, [f])).rows[0].x).toBe(true);
      }
      expect((await sdb.query(`SELECT has_function_privilege('sham_app', 'idem_state(text,text)', 'EXECUTE') AS x`)).rows[0].x).toBe(false);
    }
  });

  it('idem_sweep keeps the newest finished entries up to the maximum', async () => {
    // The solo database: the cap is a global delete of finished rows, and the suites share the main database in parallel.
    const solo = await superDb(true);
    try {
      const base = Date.now();
      for (let i = 0; i < 5; i++) {
        await solo.query(`INSERT INTO idempotency_keys (id, body_hash, at_ms, state, result) VALUES ($1, $2, $3, 'done', '{"v":1}'::jsonb)`, [`${user}|sweep|k${i}-${TAG}-0000`, 'a'.repeat(64), base - i * 1000]);
      }
      await jobQuery(solo, `SELECT idem_sweep($1::bigint, $2::bigint, $3::bigint, 2)`, [base, 24 * 3600_000, 600_000]);
      const left = await solo.query(`SELECT id FROM idempotency_keys WHERE id LIKE $1 ORDER BY at_ms DESC`, [`${user}|sweep|%`]);
      expect(left.rows.map((r) => r.id.split('|')[2].slice(0, 2))).toContain('k0');
      expect(left.rows.length).toBeLessThanOrEqual(2);
      await solo.query(`DELETE FROM idempotency_keys WHERE id LIKE $1`, [`${user}|sweep|%`]);
    } finally {
      await solo.end();
    }
  });

  it('the write doors refuse a session without the signed idempotency job context (9514)', async () => {
    const id = `${user}|gate|k-${TAG}-00000000`;
    const hash = 'a'.repeat(64);
    const now = Date.now();
    for (const call of [
      `SELECT idem_begin('${id}', '${hash}', ${now}::bigint, 1000::bigint, 1000::bigint)`,
      `SELECT idem_finish('${id}', '{"v":1}'::jsonb)`,
      `SELECT idem_release('${id}')`,
      `SELECT idem_sweep(${now}::bigint, 1000::bigint, 1000::bigint, 10)`,
    ]) {
      await expect(sdb.query(call)).rejects.toMatchObject({ code: '42501' });
    }
    // idem_get is a read of the caller's own row and stays open to the role.
    await expect(sdb.query(`SELECT idem_get('${id}', '${hash}')`)).resolves.toBeDefined();
  });
});
