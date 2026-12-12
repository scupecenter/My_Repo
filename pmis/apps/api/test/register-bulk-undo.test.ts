import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { createRec, patch, recPath, team, PROC } from './reg-helpers';

/**
 * Migration 1160 (FR-13): a bulk change is kept as one audit batch and undone record by record through the normal edit path, only where the
 * record still holds the value the batch wrote. Region 7 like the other register suites, one test at a time (the matrix lock).
 */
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

describe('bulk change undo (1160)', () => {
  it('records a batch, lists it, undoes what is unchanged and leaves what changed since, once', async () => {
    const t = await team(app, db, 'procurement', 'procurement', 7);
    const a = await createRec(t, { ...PROC, pr_no: 'PR-B1' }, { record_type: 'pr' });
    const b = await createRec(t, { ...PROC, pr_no: 'PR-B2' }, { record_type: 'pr' });
    // the bulk edit itself: the web app changes each record through the normal edit path, then records the batch
    const a2 = await patch(t.entry.api, 'procurement', a.id, a.version, { data: { order_status: 'Closed' } });
    const b2 = await patch(t.entry.api, 'procurement', b.id, b.version, { data: { order_status: 'Closed' } });
    expect(a2.status).toBe(200);
    expect(b2.status).toBe(200);
    const items = [
      { id: a.id, field: 'order_status', before: 'Open', after: 'Closed' },
      { id: b.id, field: 'order_status', before: 'Open', after: 'Closed' },
    ];
    const rec = await t.entry.api.call('post', '/registers/procurement/bulk-batches', { kind: 'edit', items });
    expect(rec.status).toBe(201);
    const batch = rec.body.batch_id as string;
    const list = await t.entry.api.call('get', '/registers/procurement/bulk-batches');
    expect(list.body.map((x: { batch_id: string }) => x.batch_id)).toContain(batch);
    // another person never sees or undoes it
    const other = await t.review.api.call('post', `/registers/procurement/bulk-batches/${batch}/undo`);
    expect(other.status).toBe(404);
    // record b changes again before the undo: it is left as it is
    await patch(t.entry.api, 'procurement', b.id, b2.body.version, { data: { order_status: 'Cancelled' } });
    const undo = await t.entry.api.call('post', `/registers/procurement/bulk-batches/${batch}/undo`);
    expect(undo.status).toBe(200);
    expect(undo.body).toMatchObject({ undone: 1, left: 1 });
    const ga = await t.entry.api.call('get', recPath('procurement', a.id));
    const gb = await t.entry.api.call('get', recPath('procurement', b.id));
    expect(ga.body.data.order_status).toBe('Open');
    expect(gb.body.data.order_status).toBe('Cancelled');
    // closed once
    const again = await t.entry.api.call('post', `/registers/procurement/bulk-batches/${batch}/undo`);
    expect(again.status).toBe(409);
    const after = await t.entry.api.call('get', '/registers/procurement/bulk-batches');
    expect(after.body.map((x: { batch_id: string }) => x.batch_id)).not.toContain(batch);
  });

  it('refuses an empty or malformed batch', async () => {
    const t = await team(app, db, 'procurement', 'procurement', 7);
    const empty = await t.entry.api.call('post', '/registers/procurement/bulk-batches', { kind: 'edit', items: [] });
    expect(empty.status).toBe(422);
    const bad = await t.entry.api.call('post', '/registers/procurement/bulk-batches', { kind: 'nope', items: [{ id: 'x', field: 'a', before: 1, after: 2 }] });
    expect(bad.status).toBe(422);
  });
});
