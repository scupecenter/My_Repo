import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';

/** Negative cases of the GECOL order warnings impact preview (3823): the schema refuses each bad shape with 422, and a caller without the right gets 403. Stacked on gecol-order-impact.test.ts. */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let reader: Actor;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  reader = await actor(app, db, { level: 'entry' });
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const post = (who: Actor, body: unknown) => who.api.call('post', '/settings/impact-preview', body);
const gecol = (body: unknown) => post(admin, { key: 'gecol.order_warnings', body });
const chain = (n: number) => Array.from({ length: n }, (_, i) => `f${i}`);

describe('GECOL order warnings impact preview, refused bodies (3823)', () => {
  it('refuses a chain of one field, a chain of 21, and 11 chains', async () => {
    expect((await gecol({ enabled: true, chains: [['order_date']], billing_after: null })).status).toBe(422);
    expect((await gecol({ enabled: true, chains: [chain(21)], billing_after: null })).status).toBe(422);
    expect((await gecol({ enabled: true, chains: Array.from({ length: 11 }, () => ['a', 'b']), billing_after: null })).status).toBe(422);
  });
  it('refuses an empty or too long field code, and billing_after left out', async () => {
    expect((await gecol({ enabled: true, chains: [['order_date', '']], billing_after: null })).status).toBe(422);
    expect((await gecol({ enabled: true, chains: [['order_date', 'x'.repeat(61)]], billing_after: null })).status).toBe(422);
    expect((await gecol({ enabled: true, chains: [['order_date', 'delivery_date']], billing_after: '' })).status).toBe(422);
    expect((await gecol({ enabled: true, chains: [['order_date', 'delivery_date']] })).status).toBe(422);
  });
  it('refuses a non-boolean enabled, an unknown extra key and a body that is not an object', async () => {
    expect((await gecol({ enabled: 'yes', chains: [['a', 'b']], billing_after: null })).status).toBe(422);
    expect((await gecol({ enabled: true, chains: [['a', 'b']], billing_after: null, extra: 1 })).status).toBe(422);
    expect((await gecol('text')).status).toBe(422);
    expect((await gecol(null)).status).toBe(422);
  });
  it('accepts the largest allowed shape, and a caller without the right gets 403', async () => {
    const ok = await gecol({ enabled: false, chains: Array.from({ length: 10 }, () => chain(20)), billing_after: 'x'.repeat(60) });
    expect(ok.status).toBe(200);
    expect((await post(reader, { key: 'gecol.order_warnings', body: { enabled: false, chains: [['a', 'b']], billing_after: null } })).status).toBe(403);
  });
});
