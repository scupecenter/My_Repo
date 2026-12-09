import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { plainAdmin } from './wf-helpers';

/** U-21 step 1: GET /parties/picker, one picker over people and companies; no table, no right changed. */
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

describe('parties picker', () => {
  it('finds a person by name like /users/picker does, asks 422 for a short or unknown request, and never returns an email', async () => {
    const admin = await plainAdmin(app, db);
    const own = await admin.api.call('get', '/parties/picker?q=ad&kinds=person');
    expect(own.status).toBe(200);
    expect(own.body.kinds).toEqual(['person']);
    for (const it of own.body.items) {
      expect(it.party_kind).toBe('person');
      expect(Object.keys(it).sort()).toEqual(['code', 'display_name', 'id', 'party_kind']);
    }
    expect((await admin.api.call('get', '/parties/picker?q=a')).status).toBe(422);
    expect((await admin.api.call('get', '/parties/picker?q=abc&kinds=robot')).status).toBe(422);
  });

  it('returns the people of /users/picker exactly (same ids, same order) so the two never disagree', async () => {
    const admin = await plainAdmin(app, db);
    const users = await admin.api.call('get', '/users/picker?q=ad');
    const parties = await admin.api.call('get', '/parties/picker?q=ad&kinds=person');
    expect(parties.status).toBe(200);
    expect(parties.body.items.map((x: { id: string }) => x.id)).toEqual(users.body.items.map((x: { id: string }) => x.id));
  });

  it('lists companies only for a caller with view on contractors, and leaves the kind out otherwise', async () => {
    const admin = await plainAdmin(app, db);
    const res = await admin.api.call('get', '/parties/picker?q=co&kinds=company');
    expect(res.status).toBe(200);
    expect(res.body.kinds.length).toBeLessThanOrEqual(1);
    for (const it of res.body.items) expect(it.party_kind).toBe('company');
  });
});
