import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asOfSql } from '../src/dashboard/dashboard-ops.service';
import { startApp, superDb } from './helpers';
import { plainAdmin } from './wf-helpers';
import type { Actor } from './wf-helpers';

describe('asOfSql (DB-P10b step 3)', () => {
  it('is today when there is no date or the day is not in the past', () => {
    const today = new Date().toISOString().slice(0, 10);
    for (const v of [undefined, null, today, '2999-01-01']) {
      const a = asOfSql(v);
      expect(a.ref).toBeNull();
      expect(a.day.sql).toBe('CURRENT_DATE');
    }
  });
  it('refuses a malformed or impossible date with 422 validation_failed, never a silent fallback', () => {
    for (const v of ['', 'yesterday', '2026-13', '2020-02-30', '2021-02-29', '2020-13-01', '15-01-2020']) {
      let err: { getStatus?: () => number; code?: string; opts?: { errors?: { path: string; code: string }[] } } | undefined;
      try {
        asOfSql(v);
      } catch (e) {
        err = e as typeof err;
      }
      expect(err?.getStatus?.(), v).toBe(422);
      expect(err?.code, v).toBe('validation_failed');
      expect(err?.opts?.errors, v).toEqual([{ path: '/ref_date', code: 'invalid', message: 'ref_date is a date, YYYY-MM-DD.' }]);
    }
  });
  it('rebuilds for a past day', () => {
    const a = asOfSql('2020-01-15');
    expect(a.ref).toBe('2020-01-15');
    expect(a.day.values).toEqual(['2020-01-15']);
    expect(a.cut.values).toEqual(['2020-01-15']);
  });
});

/** The same rule at the real API door: GET /dashboard/ops?ref_date=... answers 422, not today and not a database 500. */
describe('GET /dashboard/ops ref_date validation', () => {
  let app: NestExpressApplication;
  let db: Client;
  let admin: Actor;
  beforeAll(async () => {
    app = await startApp();
    db = await superDb();
    admin = await plainAdmin(app, db, false);
  });
  afterAll(async () => {
    await app?.close();
    await db?.end();
  });

  it('answers 422 validation_failed for a malformed ref_date', async () => {
    const r = await admin.api.call('get', '/dashboard/ops?ref_date=yesterday');
    expect(r.status, JSON.stringify(r.body)).toBe(422);
    expect(r.body.code).toBe('validation_failed');
    expect(r.body.errors).toEqual(expect.arrayContaining([expect.objectContaining({ path: '/ref_date' })]));
  });

  it('answers 422 validation_failed for an impossible ref_date (2020-02-30), not 500', async () => {
    const r = await admin.api.call('get', '/dashboard/ops?ref_date=2020-02-30');
    expect(r.status, JSON.stringify(r.body)).toBe(422);
    expect(r.body.code).toBe('validation_failed');
    expect(r.body.errors).toEqual(expect.arrayContaining([expect.objectContaining({ path: '/ref_date' })]));
  });

  it('still answers 200 for a real past ref_date', async () => {
    const r = await admin.api.call('get', '/dashboard/ops?ref_date=2020-01-15');
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.ref_date).toBe('2020-01-15');
  });
});
