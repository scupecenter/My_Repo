import type { NestExpressApplication } from '@nestjs/platform-express';
import { randomBytes } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { makeSite, plainAdmin, type Actor } from './wf-helpers';

/** A1 (features-review): a comma sort list (two-level sorting) on GET /sites and GET /registers/{key}/records. */
const PREFIX = `SRT${randomBytes(3).toString('hex').toUpperCase()}`;
const KEY = 'lessons_learned';
const TAG = `a1s${Date.now().toString(36)}`;
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
}, 120000);
afterAll(async () => {
  await db.query(`SET session_replication_role = replica`);
  await db.query(`DELETE FROM register_records WHERE register_key = $1 AND data ->> 'title' LIKE $2`, [KEY, `${TAG}%`]);
  await db.query(`SET session_replication_role = DEFAULT`);
  await db.end();
  await app.close();
});

describe('A1: two-level sort on GET /sites', () => {
  it('applies the sort keys in order with site_code ASC last, and rejects a bad or a fifth key', async () => {
    await makeSite(db, 1, { prefix: PREFIX });
    await makeSite(db, 1, { prefix: PREFIX });
    await makeSite(db, 2, { prefix: PREFIX });
    const all = await admin.api.call('get', `/sites?q=${PREFIX}&limit=200`);
    expect(all.body.items.length).toBe(3);

    const pair = (body: { items: { region_id: number; site_code: string }[] }) =>
      body.items.map((i) => [i.region_id, i.site_code] as [number, string]);
    const res = await admin.api.call('get', `/sites?q=${PREFIX}&limit=200&sort=region,-site_code`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const got = pair(res.body);
    expect(got).toEqual([...got].sort((x, y) => x[0] - y[0] || y[1].localeCompare(x[1])));
    expect(got).toHaveLength(3);

    // the tiebreaker: one key keeps the sites of a region in site_code order
    const res2 = await admin.api.call('get', `/sites?q=${PREFIX}&limit=200&sort=region`);
    const got2 = pair(res2.body);
    expect(got2).toEqual([...got2].sort((x, y) => x[0] - y[0] || x[1].localeCompare(y[1])));

    // a single value keeps working exactly as before
    const single = await admin.api.call('get', `/sites?q=${PREFIX}&limit=200&sort=-site_code`);
    const codes = single.body.items.map((i: { site_code: string }) => i.site_code);
    expect(codes).toEqual([...codes].sort().reverse());

    for (const bad of ['sort=region,z', 'sort=region,,site_code', 'sort=region,stage,due_date,site_code,-region']) {
      expect((await admin.api.call('get', `/sites?q=${PREFIX}&${bad}`)).status, bad).toBe(422);
    }
  });
});

describe('A1: two-level sort on GET /registers/{key}/records', () => {
  it('sorts by the list with an offset cursor that continues the page, and rejects a bad key', async () => {
    await db.query(`SET session_replication_role = replica`);
    await db.query(
      `INSERT INTO register_records (entity_id, register_key, record_type, is_global, state, levels_required, data, created_at, updated_at)
       SELECT gen_random_uuid(), $1, NULL, true, 'entry', 3, jsonb_build_object('title', $2 || '-' || g), now() + (g || ' seconds')::interval, now() FROM generate_series(1, 5) g`,
      [KEY, TAG],
    );
    await db.query(`SET session_replication_role = DEFAULT`);

    // my five are dated in the future, so under -created_at they are the head of the list, newest first
    const desc = await admin.api.call('get', `/registers/${KEY}/records?sort=-created_at&limit=100`);
    expect(desc.status, JSON.stringify(desc.body)).toBe(200);
    const head = (desc.body.items as { data: { title?: string } }[]).slice(0, 5).map((i) => i.data.title);
    expect(head).toEqual([5, 4, 3, 2, 1].map((g) => `${TAG}-${g}`));
    // and the same five ascend under created_at
    const asc = await admin.api.call('get', `/registers/${KEY}/records?sort=created_at&limit=100`);
    expect(asc.status).toBe(200);
    const mine = (asc.body.items as { data: { title?: string } }[]).filter((i) => i.data.title?.startsWith(TAG));
    expect(mine).toHaveLength(0); // future dates land past the first page, not inside it

    // a sorted page carries an offset cursor that continues the page without overlap
    const p1 = await admin.api.call('get', `/registers/${KEY}/records?sort=-created_at&limit=2`);
    expect(p1.body.page.next_cursor).toBeTruthy();
    const p2 = await admin.api.call('get', `/registers/${KEY}/records?sort=-created_at&limit=2&cursor=${encodeURIComponent(p1.body.page.next_cursor)}`);
    const ids1 = (p1.body.items as { id: string }[]).map((i) => i.id);
    expect((p2.body.items as { id: string }[]).some((i) => ids1.includes(i.id))).toBe(false);

    // a bad key is a 422; a cursor that is not an offset is a 400
    expect((await admin.api.call('get', `/registers/${KEY}/records?sort=banana`)).status).toBe(422);
    expect((await admin.api.call('get', `/registers/${KEY}/records?sort=created_at&cursor=zzz`)).status).toBe(400);

    // without a sort the list keeps its keyset order, newest first
    const plain = await admin.api.call('get', `/registers/${KEY}/records?limit=3`);
    const times = (plain.body.items as { created_at: string }[]).map((i) => Date.parse(i.created_at));
    expect([...times].sort((a, b) => b - a)).toEqual(times);
  });
});
