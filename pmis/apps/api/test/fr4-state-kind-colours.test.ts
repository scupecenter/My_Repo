import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { Api, startApp, superDb } from './helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';
import { G } from './reg-helpers';

/**
 * Migration 1384 (FR-4 step 3): the global colour override of each state kind, the setting state_kinds.colours. Every signed-in user reads;
 * a System Admin (or an all-regions delegate of settings edit) changes with a reason and If-Match, audited. Null is the shared default.
 */
let app: NestExpressApplication;
let db: PgClient;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.query(`DELETE FROM settings WHERE key = 'state_kinds.colours'`);
  await db.end();
  await app.close();
});

const etag = (res: { headers: Record<string, unknown> }): string => String(res.headers.etag);

describe('Settings, Lists: the state-kind colours (FR-4)', () => {
  it('every signed-in user reads (defaults null); only an admin edits; validated, If-Match, same-object conflict, audited', async () => {
    const admin = await plainAdmin(app, db, false);
    const plain: Actor = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
    const rp = await plain.api.call('get', '/settings/state-kind-colours');
    expect(rp.status).toBe(200);
    expect(rp.body).toMatchObject({ colours: { open: null, progress: null, waiting: null, done: null, late: null, rejected: null, neutral: null }, can_edit: false });
    expect((await new Api(app).raw('get', '/settings/state-kind-colours')).status).toBe(401);
    const cur = await admin.api.call('get', '/settings/state-kind-colours');
    expect(cur.body).toMatchObject({ can_edit: true });

    const body = { colours: { done: '#0a7d4f', late: null }, reason: 'Done in the house green' };
    const denied = await plain.api.call('put', '/settings/state-kind-colours', body, { 'If-Match': etag(cur) });
    expect(denied.status).toBe(403);
    expect((await admin.api.call('put', '/settings/state-kind-colours', body)).status).toBe(428);
    for (const bad of [
      { colours: { done: '#0a7d4f' } },
      { colours: { done: 'green' }, reason: 'not a hex' },
      { colours: { done: '#0a7d4f' }, reason: 'ab' },
      { colours: { done: '#0a7d4f' }, reason: 'extra key', mode: 'x' },
      { colours: { done: '#0a7d4f', bogus: null }, reason: 'unknown kind' },
    ]) {
      const r = await admin.api.call('put', '/settings/state-kind-colours', bad, { 'If-Match': etag(cur) });
      expect(r.status, JSON.stringify(bad)).toBe(422);
    }

    const ok = await admin.api.call('put', '/settings/state-kind-colours', body, { 'If-Match': etag(cur) });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body).toMatchObject({ colours: { done: '#0a7d4f', late: null, open: null, neutral: null }, updated_by: { id: admin.user.id } });
    const same = await admin.api.call('put', '/settings/state-kind-colours', body, { 'If-Match': etag(ok) });
    expect(same.status).toBe(409);
    const stale = await admin.api.call('put', '/settings/state-kind-colours', { ...body, reason: 'stale tag' }, { 'If-Match': etag(cur) });
    expect(stale.status).toBe(412);
    const a = await q<{ before: any; after: any; reason: string; actor_id: string }>(db,
      `SELECT before, after, reason, actor_id::text AS actor_id FROM audit_log WHERE action = 'state_kind_colours_update' ORDER BY id DESC LIMIT 1`);
    expect(a[0]).toMatchObject({ actor_id: admin.user.id, reason: 'Done in the house green', before: { done: null }, after: { done: '#0a7d4f' } });
    const back = await admin.api.call('put', '/settings/state-kind-colours', { colours: {}, reason: 'Back to the shared defaults' }, { 'If-Match': etag(ok) });
    expect(back.status, JSON.stringify(back.body)).toBe(200);
    expect(back.body).toMatchObject({ colours: { done: null, late: null } });
  });
});
