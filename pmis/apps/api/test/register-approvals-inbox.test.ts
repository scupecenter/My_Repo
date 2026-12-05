import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { plainAdmin } from './wf-helpers';

/** G-C12: GET /registers/approvals-inbox lists the register records waiting for the caller at a review or approve level (read only, no migration). */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
beforeEach(async () => {
  await db.query('SELECT pg_advisory_lock(770101)');
});
afterEach(async () => {
  await db.query('SELECT pg_advisory_unlock(770101)');
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('register approvals inbox (G-C12)', () => {
  it('answers the counts and only records at a review or approve level; refuses a bad tab and an unknown register', async () => {
    const admin = await plainAdmin(app, db);
    const r = await admin.api.call('get', '/registers/approvals-inbox');
    expect(r.status).toBe(200);
    expect(r.body.counts.total).toBe(r.body.counts.review + r.body.counts.approve);
    for (const it of r.body.items as { state: string }[]) expect(['in_review', 'in_approval']).toContain(it.state);
    const rv = await admin.api.call('get', '/registers/approvals-inbox?tab=review');
    expect(rv.status).toBe(200);
    for (const it of rv.body.items as { ball_in_court?: { level_kind: string } }[]) expect(it.ball_in_court?.level_kind).toBe('review');
    expect((await admin.api.call('get', '/registers/approvals-inbox?tab=nope')).status).toBe(422);
    expect((await admin.api.call('get', '/registers/approvals-inbox?register_key=no_such_register')).status).toBe(404);
  });
});
