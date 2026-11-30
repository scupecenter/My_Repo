import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IdempotencyService } from '../src/common/idempotency.service';
import { DbService } from '../src/db/db.service';
import { startApp } from './helpers';

/** The Idempotency-Key store lives in PostgreSQL (migration 1405): a restart or a second process sees the same entries. */
let app: NestExpressApplication;
let idem: IdempotencyService;
let db: DbService;
const TAG = `${Date.now()}`;
const user = '00000000-0000-4000-8000-000000000001';
beforeAll(async () => {
  app = await startApp();
  idem = app.get(IdempotencyService);
  db = app.get(DbService);
});
afterAll(async () => {
  await db.client.$executeRaw`DELETE FROM idempotency_keys WHERE id LIKE ${user + '|%'}`;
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
});
