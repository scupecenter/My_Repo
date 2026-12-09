import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { startApp, superDb } from './helpers';
import { plainAdmin } from './wf-helpers';

/**
 * P3 lists library (contract 0.15.9533, no migration): POST /list-catalogues/{code}/copy makes a private copy of a list with the same settings and
 * the same active values, so a team can edit its own list without touching the shared one. Same rights and audit as create.
 */
let app: NestExpressApplication;
let db: PgClient;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('P3: a private copy of a list', () => {
  it('copies the settings and the active values, keeps the source untouched, refuses a duplicate code and a missing source', async () => {
    const admin = await plainAdmin(app, db, true);
    const code = `P3Copy${Date.now().toString(36).slice(-6)}`;
    const res = await admin.api.call('post', '/list-catalogues/Regions/copy', { code, name_en: 'Regions copy', reason: 'own list' });
    expect(res.status).toBe(201);
    const src = await admin.api.call('get', '/list-catalogues/Regions');
    const active = (src.body.values as { code: string; is_active: boolean }[]).filter((v) => v.is_active).map((v) => v.code);
    expect((res.body.values as { code: string }[]).map((v) => v.code)).toEqual(active);
    expect(res.body.critical).toBe(src.body.critical);
    expect(res.body.value_type).toBe(src.body.value_type);
    // the source is untouched (same value count as before)
    const again = await admin.api.call('get', '/list-catalogues/Regions');
    expect((again.body.values as unknown[]).length).toBe((src.body.values as unknown[]).length);
    // the values are real rows of the new list
    const rows = await q<{ n: number }>(db, `SELECT count(*)::int AS n FROM list_values WHERE catalogue_code = $1 AND is_active`, [code]);
    expect(rows[0]!.n).toBe(active.length);
    // a duplicate code and a missing source are refused
    expect((await admin.api.call('post', '/list-catalogues/Regions/copy', { code, name_en: 'Again', reason: 'own list' })).status).toBe(409);
    expect((await admin.api.call('post', '/list-catalogues/NoSuchList/copy', { code: 'P3CopyZ9', name_en: 'Nope', reason: 'own list' })).status).toBe(404);
  });
});
