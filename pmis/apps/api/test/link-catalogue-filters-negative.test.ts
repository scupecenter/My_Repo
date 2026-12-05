import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggedIn, makeAdmin, startApp, superDb } from './helpers';

/** Migration 4102: refused picker labels and filters of a register link. Every refusal is 422 and changes nothing. Stacked on link-catalogue.test.ts. */
let app: NestExpressApplication;
let db: PgClient;
let tfield: string;
type L = { from_register: string; field: string; to_register: string; same_site?: boolean; label_fields?: string[] | null; data_in?: Record<string, string[]> | null; data_not_like?: Record<string, string[]> | null };

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  const f = await db.query(`SELECT code FROM register_fields WHERE register_key = 'procurement' AND is_active ORDER BY sort_order LIMIT 1`);
  tfield = f.rows[0].code as string;
});
afterAll(async () => {
  await db.end();
});

const isTarget = (l: L) => l.from_register === 'warehouse' && l.field === 'procurement_order_id';

describe('register link picker labels and filters, refused bodies (4102)', () => {
  it('refuses each bad label or filter with 422 and leaves the saved link as it was', async () => {
    const admin = await loggedIn(app, await makeAdmin(db));
    const get = async () => (await admin.call('get', '/settings/register-links')).body as { links: L[]; version: number };
    const before = await get();
    const bad: [string, Partial<L> | Record<string, unknown>][] = [
      ['nine labels', { label_fields: Array.from({ length: 9 }, (_, i) => `f${i}`) }],
      ['upper-case label', { label_fields: ['PO_NO'] }],
      ['label ending with an arrow', { label_fields: ['a>'] }],
      ['a party that is not @party', { label_fields: ['@other'] }],
      ['labels as text', { label_fields: 'po_no' }],
      ['filter as a list', { data_in: [tfield] }],
      ['filter on a missing field', { data_in: { no_such_field: ['x'] } }],
      ['filter on an upper-case key', { data_in: { [tfield.toUpperCase() + 'X']: ['x'] } }],
      ['no values', { data_in: { [tfield]: [] } }],
      ['values as text', { data_in: { [tfield]: 'one' } }],
      ['51 values', { data_in: { [tfield]: Array.from({ length: 51 }, (_, i) => `v${i}`) } }],
      ['a value of 201 characters', { data_in: { [tfield]: ['x'.repeat(201)] } }],
      ['an empty value', { data_in: { [tfield]: [''] } }],
      ['not-like on a missing field', { data_not_like: { no_such_field: ['x'] } }],
      ['not-like with 51 values', { data_not_like: { [tfield]: Array.from({ length: 51 }, (_, i) => `v${i}`) } }],
    ];
    for (const [name, patch] of bad) {
      const r = await admin.call('put', '/settings/register-links', { links: before.links.map((l) => (isTarget(l) ? { ...l, ...patch } : l)), reason: 'a refused body' });
      expect(r.status, name).toBe(422);
    }
    const after = await get();
    expect(after.version).toBe(before.version);
    expect(after.links.find(isTarget)).toEqual(before.links.find(isTarget));
  });

  it('refuses the whole list when one link is bad, even if another link in it is fine', async () => {
    const admin = await loggedIn(app, await makeAdmin(db));
    const cur = (await admin.call('get', '/settings/register-links')).body as { links: L[]; version: number };
    const other = cur.links.find((l) => !isTarget(l))!;
    const r = await admin.call('put', '/settings/register-links', {
      links: cur.links.map((l) => (isTarget(l) ? { ...l, label_fields: ['Bad Label'] } : l === other ? { ...l, same_site: !(l.same_site === true) } : l)),
      reason: 'one bad link in the list',
    });
    expect(r.status).toBe(422);
    const now = (await admin.call('get', '/settings/register-links')).body as { links: L[] };
    expect(now.links.find((l) => l.from_register === other.from_register && l.field === other.field)?.same_site).toBe(other.same_site);
  });

  it('accepts 50 values of 200 characters, then clears them with null', async () => {
    const admin = await loggedIn(app, await makeAdmin(db));
    const cur = (await admin.call('get', '/settings/register-links')).body as { links: L[] };
    const full = await admin.call('put', '/settings/register-links', { links: cur.links.map((l) => (isTarget(l) ? { ...l, data_in: { [tfield]: Array.from({ length: 50 }, (_, i) => `${i}`.padEnd(200, 'x')) } } : l)), reason: 'the largest filter' });
    expect(full.status).toBe(200);
    const mid = (await admin.call('get', '/settings/register-links')).body as { links: L[] };
    const clear = await admin.call('put', '/settings/register-links', { links: mid.links.map((l) => (isTarget(l) ? { ...l, data_in: null, data_not_like: null, label_fields: null } : l)), reason: 'put the link back' });
    expect(clear.status).toBe(200);
  });
});
