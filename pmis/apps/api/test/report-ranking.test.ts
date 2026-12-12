import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { actor } from './wf-helpers';

/** Contract 0.15.10810: the contractor and company ranking is a ready report on the scoring engine of K5. */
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

describe('contractor ranking report', () => {
  it('is offered only with the contractors view and answers the same order as the score ranking', async () => {
    const none = await actor(app, db, { grants: [['procurement', 'view']] });
    expect((await none.api.call('get', '/reports/ready/ready')).body.items.map((i: { key: string }) => i.key)).not.toContain('contractor_ranking');
    expect((await none.api.call('post', '/reports/ready/contractor_ranking/run', {})).status).toBe(403);
    const u = await actor(app, db, { grants: [['contractors', 'view']] });
    expect((await u.api.call('get', '/reports/ready/ready')).body.items.map((i: { key: string }) => i.key)).toContain('contractor_ranking');
    const run = await u.api.call('post', '/reports/ready/contractor_ranking/run', {});
    expect(run.status).toBe(200);
    expect(run.body.key).toBe('contractor_ranking');
    expect(Number.isNaN(Date.parse(run.body.as_of))).toBe(false);
    const score = await u.api.call('get', '/reports/ready/company-score');
    expect(score.status).toBe(200);
    expect(run.body.rows.map((r: { name: string }) => r.name)).toEqual(score.body.items.map((i: { name: string }) => i.name));
    expect(run.body.columns.map((c: { code: string }) => c.code)).toEqual(expect.arrayContaining(['rank', 'name', 'total', 'state', 'schedule', 'cost_of_delay', 'adjustment']));
  });
});
