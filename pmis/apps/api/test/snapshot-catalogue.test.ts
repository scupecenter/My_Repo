import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { actor, plainAdmin } from './wf-helpers';

/** U-10 (0.15.3951, migration 3951): the snapshot catalogue and manual snapshots. Append only; System Admin or admin.settings. */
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

describe('U-10 snapshot catalogue', () => {
  it('takes a manual snapshot, lists it with the other sources and reads it back', async () => {
    const admin = await plainAdmin(app, db);
    const scope = `probe-${Date.now().toString(36)}`;
    const made = await admin.api.call('post', '/settings/snapshots', { scope, payload: { a: 1, b: ['x'] }, reason: 'catalogue probe' });
    expect(made.status).toBe(201);
    const id = made.body.id as string;
    const list = await admin.api.call('get', '/settings/snapshots?kind=manual&limit=500');
    expect(list.status).toBe(200);
    const mine = (list.body.items as { ref: string; scope: string; source_table: string; reason: string }[]).find((x) => x.ref === id);
    expect(mine).toMatchObject({ scope: `manual: ${scope}`, source_table: 'snapshots', reason: 'catalogue probe' });
    const one = await admin.api.call('get', `/settings/snapshots/${id}`);
    expect(one.status).toBe(200);
    expect(one.body.payload).toEqual({ a: 1, b: ['x'] });
    const all = await admin.api.call('get', '/settings/snapshots?limit=500');
    expect(all.status).toBe(200);
    expect(all.body.total).toBeGreaterThanOrEqual(1);
    const audit = await db.query(`SELECT 1 FROM audit_log WHERE action = 'snapshot_take' AND entity_id = $1`, [id]);
    expect(audit.rowCount).toBe(1);
  });

  it('never changes a taken snapshot, and validates the body', async () => {
    const admin = await plainAdmin(app, db);
    const made = await admin.api.call('post', '/settings/snapshots', { scope: 'immutable probe', payload: {}, reason: 'append only check' });
    const id = made.body.id as string;
    await expect(db.query(`UPDATE snapshots SET scope = 'changed' WHERE id = $1`, [id])).rejects.toThrow(/append only/);
    expect((await admin.api.call('post', '/settings/snapshots', { scope: 'x', payload: {}, reason: 'ab' })).status).toBe(422);
    expect((await admin.api.call('post', '/settings/snapshots', { scope: 'x', payload: [1], reason: 'a reason' })).status).toBe(422);
    expect((await admin.api.call('post', '/settings/snapshots', { kind: 'nope', scope: 'x', payload: {}, reason: 'a reason' })).status).toBe(422);
    expect((await admin.api.call('get', '/settings/snapshots?kind=nope')).status).toBe(422);
    expect((await admin.api.call('get', '/settings/snapshots/00000000-0000-4000-8000-000000000000')).status).toBe(404);
  });

  it('refuses a caller without admin.settings', async () => {
    const reader = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [6], modules: null });
    expect((await reader.api.call('get', '/settings/snapshots')).status).toBe(403);
    expect((await reader.api.call('post', '/settings/snapshots', { scope: 'x', payload: {}, reason: 'a reason' })).status).toBe(403);
  });
});
