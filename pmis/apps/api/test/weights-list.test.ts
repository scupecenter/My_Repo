import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { plainAdmin } from './wf-helpers';
import type { Actor } from './wf-helpers';

/**
 * The batched weight-set list (2026-11-30): one query for the sets and one for the people who changed them, instead of
 * one query per set plus one per person. The list must still return the same body as the single get, with changed_by
 * resolved to the person reference of whoever last wrote each set.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let other: Actor;

const SETS = '/settings/weight-sets';
type J = Record<string, any>;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  // weights.test.ts starts from no draft; do the same so the two suites stay independent of order.
  await db.query(`DELETE FROM weight_sets WHERE status = 'draft'`);
  admin = await plainAdmin(app, db, true);
  other = await plainAdmin(app, db, true);
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const list = async (a: Actor, qs = ''): Promise<J[]> => {
  const res = await a.api.call('get', `${SETS}${qs}`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body.items as J[];
};
const person = async (id: string): Promise<J> => {
  const r = await db.query(`SELECT display_name, employee_id FROM users WHERE id = $1::uuid`, [id]);
  return { id, display_name: r.rows[0].display_name, employee_id: r.rows[0].employee_id?.trim() ?? null };
};

describe('the batched list', () => {
  let psDraft: string;
  let hiDraft: string;

  it('resolves changed_by of every item to the person who wrote it, with two writers in one list', async () => {
    const d1 = await admin.api.call('post', SETS, { code: 'project_status', reason: 'list batch check (ps)' });
    expect(d1.status, JSON.stringify(d1.body)).toBe(201);
    psDraft = d1.body.id;
    const d2 = await other.api.call('post', SETS, { code: 'health_index', reason: 'list batch check (hi)' });
    expect(d2.status, JSON.stringify(d2.body)).toBe(201);
    hiDraft = d2.body.id;

    const items = await list(admin, '?status=draft');
    const byId = new Map(items.map((x) => [x.id as string, x]));
    expect(byId.has(psDraft)).toBe(true);
    expect(byId.has(hiDraft)).toBe(true);
    expect(byId.get(psDraft)!.changed_by).toEqual(await person(admin.user.id));
    expect(byId.get(hiDraft)!.changed_by).toEqual(await person(other.user.id));
  });

  it('returns the same body as the single get for each set', async () => {
    for (const id of [psDraft, hiDraft]) {
      const one = await admin.api.call('get', `${SETS}/${id}`);
      expect(one.status, JSON.stringify(one.body)).toBe(200);
      const item = (await list(admin, `?status=draft`)).find((x) => x.id === id);
      expect(item).toEqual(one.body);
    }
  });

  it('keeps the code filter on the batched path', async () => {
    const items = await list(admin, '?code=health_index&status=draft');
    expect(items.map((x) => x.id)).toEqual([hiDraft]);
  });
});
