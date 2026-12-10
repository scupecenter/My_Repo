import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { plainAdmin } from './wf-helpers';
import type { Actor } from './wf-helpers';

/**
 * Grid Excel features, batch 1 (0.15.1373; spec docs/plans/specs/grid-excel-features.md): the multi-column sort of
 * GET /registers/{key}/records. Whitelisted columns (the system columns and the active single-value text, number, date
 * and list fields), up to 4 keys, blanks last whatever the direction, the fixed order (created_at DESC, id DESC) breaks
 * ties, and with a sort the cursor carries an offset. Anything else is 422 at /sort.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
const KEY = 'lessons_learned';
const TAG = `rsort${Date.now().toString(36)}`;
const TEXT = `${TAG}_text`;
const NUM = `${TAG}_num`;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  await db.query(`INSERT INTO register_fields (register_key, code, label_en, field_type, sort_order) VALUES ($1, $2, 'Sort probe text', 'text', 993), ($1, $3, 'Sort probe number', 'number', 994)`, [KEY, TEXT, NUM]);
  await db.query(`SET session_replication_role = replica`); // bulk fixture: no row triggers
  await db.query(
    `INSERT INTO register_records (entity_id, register_key, record_type, is_global, state, levels_required, data, created_at, updated_at)
     SELECT gen_random_uuid(), $1, NULL, true, 'entry', 3,
       jsonb_build_object('title', $2::text || '-' || g, $3::text, CASE WHEN g % 5 = 0 THEN NULL ELSE ('word' || (g % 3))::text END, $4::text, CASE WHEN g % 4 = 0 THEN NULL ELSE (100 - g % 13)::text END),
       now() - (g || ' seconds')::interval, now() FROM generate_series(1, 20) g`,
    [KEY, TAG, TEXT, NUM],
  );
  await db.query(`SET session_replication_role = DEFAULT`);
}, 120000);
afterAll(async () => {
  await db.query(`SET session_replication_role = replica`);
  await db.query(`DELETE FROM register_records WHERE register_key = $1 AND data ->> 'title' LIKE $2`, [KEY, `${TAG}%`]);
  await db.query(`DELETE FROM register_fields WHERE register_key = $1 AND code IN ($2, $3)`, [KEY, TEXT, NUM]);
  await db.query(`SET session_replication_role = DEFAULT`);
  await app.close();
  await db.end();
});

const get = (qs: string) => admin.api.call('get', `/registers/${KEY}/records?q=${TAG}&limit=100&${qs}`);
const titles = (res: { body: { items: { data: Record<string, unknown> }[] } }) => res.body.items.map((i) => String(i.data.title));

describe('register records multi-column sort (0.15.1373)', () => {
  it('sorts a text field ascending with blanks last', async () => {
    const res = await get(`sort=${TEXT}.asc`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const vals = res.body.items.map((i: { data: Record<string, unknown> }) => (i.data[TEXT] ?? null) as string | null);
    const filled = vals.filter((v: string | null) => v !== null);
    expect([...filled].sort((a: string, b: string) => a.localeCompare(b))).toEqual(filled);
    expect(vals.slice(filled.length).every((v: string | null) => v === null)).toBe(true);
  });

  it('sorts a number field numerically, descending', async () => {
    const res = await get(`sort=${NUM}.desc`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const vals = res.body.items.map((i: { data: Record<string, unknown> }) => (i.data[NUM] ?? null) as string | null).filter((v: string | null) => v !== null).map(Number);
    expect([...vals].sort((a: number, b: number) => b - a)).toEqual(vals);
    expect(vals.length).toBeGreaterThan(0);
  });

  it('applies the keys in order and breaks ties by the fixed order', async () => {
    const res = await get(`sort=${TEXT}.asc,${NUM}.desc`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const rows = res.body.items.map((i: { data: Record<string, unknown>; created_at: string }) => ({ t: i.data[TEXT] as string | null, n: i.data[NUM] as string | null, c: i.created_at }));
    const sorted = [...rows].sort((a, b) => {
      if ((a.t ?? '') !== (b.t ?? '')) { if (a.t === null) return 1; if (b.t === null) return -1; return String(a.t).localeCompare(String(b.t)); }
      if ((a.n ?? '') !== (b.n ?? '')) { if (a.n === null) return 1; if (b.n === null) return -1; return Number(b.n) - Number(a.n); }
      return Date.parse(b.c) - Date.parse(a.c);
    });
    expect(rows).toEqual(sorted);
  });

  it('refuses a column outside the whitelist, a fifth key and a bad direction', async () => {
    for (const qs of [`sort=not_a_column.asc`, `sort=${TEXT}.asc,${NUM}.asc,state.asc,site_code.asc,created_at.asc`, `sort=${TEXT}.up`]) {
      const res = await get(qs);
      expect(res.status, qs).toBe(422);
      expect(JSON.stringify(res.body)).toContain('/sort');
    }
  });

  it('sorts the system column created_at and pages with an offset cursor', async () => {
    const res = await admin.api.call('get', `/registers/${KEY}/records?q=${TAG}&limit=8&sort=created_at.asc`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const first = titles(res);
    expect(first).toHaveLength(8);
    const times = res.body.items.map((i: { created_at: string }) => Date.parse(i.created_at));
    expect([...times].sort((a: number, b: number) => a - b)).toEqual(times);
    const next = (res.body.page as { next_cursor: string | null }).next_cursor;
    expect(next).not.toBeNull();
    const p2 = await admin.api.call('get', `/registers/${KEY}/records?q=${TAG}&limit=8&sort=created_at.asc&cursor=${encodeURIComponent(next as string)}`);
    expect(p2.status, JSON.stringify(p2.body)).toBe(200);
    const second = titles(p2);
    expect(second.length).toBeGreaterThan(0);
    expect(second.some((x) => first.includes(x))).toBe(false);
    const p3 = await admin.api.call('get', `/registers/${KEY}/records?q=${TAG}&limit=8&sort=created_at.asc&cursor=${encodeURIComponent((p2.body.page as { next_cursor: string }).next_cursor)}`);
    const total = first.length + second.length + (p3.body.items as unknown[]).length;
    expect(total).toBe(20);
  });
});
