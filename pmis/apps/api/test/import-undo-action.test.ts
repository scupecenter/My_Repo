import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { actor } from './wf-helpers';

/** DI-14 step 2 (0.15.928): the undo door refuses a missing reason and an unknown batch before it touches anything. */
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

describe('import batch undo action', () => {
  it('needs a reason, and an unknown or malformed batch is not found', async () => {
    const a = await actor(app, db, { level: 'entry', grants: G('registers', 'view', 'edit'), regions: [8], modules: null });
    const u = '00000000-0000-4000-8000-000000000009';
    expect((await a.api.call('post', `/import-batches/${u}/undo-run`, {})).status).toBe(422);
    expect((await a.api.call('post', `/import-batches/${u}/undo-run`, { reason: 'ab' })).status).toBe(422);
    expect((await a.api.call('post', `/import-batches/${u}/undo-run`, { reason: 'Wrong file' })).status).toBe(404);
    expect((await a.api.call('post', `/import-batches/not-a-uuid/undo-run`, { reason: 'Wrong file' })).status).toBe(404);
  });
});
