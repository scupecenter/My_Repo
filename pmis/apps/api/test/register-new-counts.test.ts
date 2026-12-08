import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { Actor, plainAdmin } from './wf-helpers';

/**
 * ENG-17 (contract 0.15.1459, migration 1459): the register menu counters. A register the user never opened counts 0; once a marker exists the count is the
 * current non-voided records changed after it; opening the register (POST seen) sets the marker to now and clears the counter. The marker is the caller's
 * own row (a second user keeps their own); an unknown register is 404. Reading the counters writes nothing. Item 27 (2026-12-01): the
 * caller's own edits do not count (register_steps), and the response carries seen_at for the list highlight.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let other: Actor;

const count = async (a: Actor, key: string): Promise<number | undefined> => {
  const r = await a.api.call('get', '/registers/new-counts');
  expect(r.status).toBe(200);
  return (r.body.items as { register_key: string; count: number }[]).find((i) => i.register_key === key)?.count;
};

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  other = await plainAdmin(app, db);
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('register menu counters', () => {
  it('counts 0 before the first visit, the changed records after an older marker, and 0 again once the register is opened', async () => {
    expect(await count(admin, 'procurement')).toBe(0);
    await db.query(`INSERT INTO register_seen (user_id, register_key, seen_at) VALUES ($1::uuid, 'procurement', now() - interval '3650 days')
      ON CONFLICT (user_id, register_key) DO UPDATE SET seen_at = excluded.seen_at`, [admin.user.id]);
    const expected = (await db.query(`SELECT count(*)::int AS n FROM register_records r WHERE r.register_key = 'procurement' AND r.state <> 'voided'
      AND NOT EXISTS (SELECT 1 FROM register_records x WHERE x.entity_id = r.entity_id AND x.version_no > r.version_no)`)).rows[0].n as number;
    expect(await count(admin, 'procurement')).toBe(expected);
    const seen = await admin.api.call('post', '/registers/procurement/seen', {});
    expect(seen.status).toBe(200);
    expect(await count(admin, 'procurement')).toBe(0);
    // the marker is personal: the other user, who never opened it, still counts 0 and has no row
    expect(await count(other, 'procurement')).toBe(0);
    const rows = (await db.query(`SELECT count(*)::int AS n FROM register_seen WHERE user_id = $1::uuid AND register_key = 'procurement'`, [other.user.id])).rows[0].n as number;
    expect(rows).toBe(0);
  });
  it(`ignores the caller's own edits and returns seen_at (item 27, 2026-12-01)`, async () => {
    await db.query(`INSERT INTO register_seen (user_id, register_key, seen_at) VALUES ($1::uuid, 'procurement', now() - interval '3650 days')
      ON CONFLICT (user_id, register_key) DO UPDATE SET seen_at = excluded.seen_at`, [admin.user.id]);
    const baseline = await count(admin, 'procurement');
    expect(baseline).toBeGreaterThan(0);
    const r = await admin.api.call('get', '/registers/new-counts');
    const item = (r.body.items as { register_key: string; seen_at: string | null }[]).find((i) => i.register_key === 'procurement');
    expect(item?.seen_at).not.toBeNull();
    // every changed record's post-marker steps are the caller's own: the count drops to 0
    await db.query(`INSERT INTO register_steps (record_id, level, action, acted_by)
      SELECT r.id, 1, 'edit', $1::uuid FROM register_records r
      WHERE r.register_key = 'procurement' AND r.state <> 'voided'
        AND NOT EXISTS (SELECT 1 FROM register_records x WHERE x.entity_id = r.entity_id AND x.version_no > r.version_no)`, [admin.user.id]);
    expect(await count(admin, 'procurement')).toBe(0);
    // one step by somebody else brings that record back
    await db.query(`INSERT INTO register_steps (record_id, level, action, acted_by)
      SELECT r.id, 1, 'edit', $1::uuid FROM register_records r
      WHERE r.register_key = 'procurement' AND r.state <> 'voided'
        AND NOT EXISTS (SELECT 1 FROM register_records x WHERE x.entity_id = r.entity_id AND x.version_no > r.version_no)
      ORDER BY r.id LIMIT 1`, [other.user.id]);
    expect(await count(admin, 'procurement')).toBe(1);
  });
  it('is 404 for a register that does not exist', async () => {
    expect((await admin.api.call('post', '/registers/no_such_register/seen', {})).status).toBe(404);
  });
});
