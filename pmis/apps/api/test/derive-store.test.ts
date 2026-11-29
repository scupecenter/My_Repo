import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { GECOL, createRec, recPath, team } from './reg-helpers';
import { plainAdmin } from './wf-helpers';
import { partyWithContract } from './p4b-helpers';

/** LH-14 (migration 1193): a derive rule in mode store keeps its value, follows a change of the source record, and reads the same as in mode show. */
let app: NestExpressApplication;
let db: PgClient;
let saved: unknown;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  saved = (await db.query(`SELECT value FROM settings WHERE key = 'derive.rules'`)).rows[0]?.value;
});
beforeEach(async () => { await db.query('SELECT pg_advisory_lock(770101)'); });
afterEach(async () => { await db.query('SELECT pg_advisory_unlock(770101)'); });
afterAll(async () => {
  if (saved) await db.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'derive.rules'`, [JSON.stringify(saved)]);
  else await db.query(`DELETE FROM settings WHERE key = 'derive.rules'`);
  await db.end();
  await app.close();
});

describe('derive store mode', () => {
  it('refuses an unknown mode and stores the value of a store rule, then follows the source', async () => {
    const t = await team(app, db, 'gecol', 'gecol', 7);
    const g = await createRec(t, GECOL);
    const party = await partyWithContract(db, { name: 'Store Co', type: 'cw_contractor' });
    const src = await db.query(
      `INSERT INTO register_records (entity_id, version_no, register_key, site_id, region_id, state, is_current, data, approved_at, current_level, external_party_id)
       VALUES (gen_random_uuid(), 1, 'procurement', $1, 7, 'approved', true, '{}'::jsonb, now(), 3, $2) RETURNING id`, [t.site.id, party]);
    const admin = await plainAdmin(app, db);
    const cur = (await admin.api.call('get', '/settings/derive-rules')).body as { version: number; rules: Record<string, unknown>[] };
    const put = (rules: unknown[], version: number) => admin.api.call('put', '/settings/derive-rules', { reason: 'derive store test', rules }, { 'If-Match': `"${version}"` });
    expect((await put(cur.rules.map((r) => ({ ...r, mode: 'sometimes' })), cur.version)).status).toBe(422);
    const on = await put(cur.rules.map((r) => ({ ...r, enabled: true, mode: 'store' })), cur.version);
    expect(on.status).toBe(200);

    const read = async () => (await t.entry.api.call('get', recPath('gecol', g.id))).body as Record<string, any>;
    expect((await read()).derived.procurement_contractor).toMatchObject({ name: 'Store Co' });
    const stored = await db.query(`SELECT value FROM derive_stored WHERE rule_key = 'gecol_procurement_contractor'`);
    expect(stored.rows.length).toBeGreaterThanOrEqual(1);

    // the source changes: the target is queued and the next read shows the new value
    const other = await partyWithContract(db, { name: 'Second Co', type: 'cw_contractor' });
    await db.query(`UPDATE register_records SET external_party_id = $2 WHERE id = $1`, [src.rows[0].id, other]);
    const q = await db.query(`SELECT count(*)::int AS n FROM derive_events WHERE rule_key = 'gecol_procurement_contractor'`);
    expect(q.rows[0].n).toBeGreaterThanOrEqual(1);
    expect((await read()).derived.procurement_contractor).toMatchObject({ name: 'Second Co' });

    // back to show: nothing stays stored
    const cur2 = (await admin.api.call('get', '/settings/derive-rules')).body as { version: number; rules: Record<string, unknown>[] };
    expect((await put(cur2.rules.map((r) => ({ ...r, mode: 'show' })), cur2.version)).status).toBe(200);
    expect((await db.query(`SELECT count(*)::int AS n FROM derive_stored`)).rows[0].n).toBe(0);
    expect((await read()).derived.procurement_contractor).toMatchObject({ name: 'Second Co' });
  });

  it('keeps the stored tables out of reach of the app role', async () => {
    const g = await db.query(`SELECT has_table_privilege('pmis_app', 'derive_stored', 'INSERT') AS w`);
    expect(g.rows[0].w).toBe(false);
  });
});

describe('derive list column (migration 1199)', () => {
  it('offers a store rule as a column and sorts by it; a show rule is not a column', async () => {
    const t = await team(app, db, 'gecol', 'gecol', 7);
    await createRec(t, GECOL);
    const party = await partyWithContract(db, { name: 'Column Co', type: 'cw_contractor' });
    await db.query(
      `INSERT INTO register_records (entity_id, version_no, register_key, site_id, region_id, state, is_current, data, approved_at, current_level, external_party_id)
       VALUES (gen_random_uuid(), 1, 'procurement', $1, 7, 'approved', true, '{}'::jsonb, now(), 3, $2)`, [t.site.id, party]);
    const admin = await plainAdmin(app, db);
    const cur = (await admin.api.call('get', '/settings/derive-rules')).body as { version: number; rules: Record<string, unknown>[] };
    const put = (rules: unknown[], version: number) => admin.api.call('put', '/settings/derive-rules', { reason: 'derive column test', rules }, { 'If-Match': `"${version}"` });
    const cols = async () => {
      const defs = (await t.entry.api.call('get', '/registers')).body.items as { register_key: string; derived_columns?: { code: string }[] }[];
      return (defs.find((d) => d.register_key === 'gecol')?.derived_columns ?? []).map((c) => c.code);
    };
    const sortStatus = async (dir: string) => (await t.entry.api.call('get', '/registers/gecol/records?sort=' + dir + 'derive:procurement_contractor&limit=50')).status;

    // show mode (as seeded): no column, and the sort is refused
    expect((await put(cur.rules.map((r) => ({ ...r, enabled: true, mode: 'show' })), cur.version)).status).toBe(200);
    expect(await cols()).not.toContain('procurement_contractor');
    expect(await sortStatus('')).toBe(422);

    // store mode: the column is offered and both directions answer, rows with a value first
    const cur2 = (await admin.api.call('get', '/settings/derive-rules')).body as { version: number; rules: Record<string, unknown>[] };
    expect((await put(cur2.rules.map((r) => ({ ...r, enabled: true, mode: 'store' })), cur2.version)).status).toBe(200);
    expect(await cols()).toContain('procurement_contractor');
    expect(await sortStatus('')).toBe(200);
    expect(await sortStatus('-')).toBe(200);
    const asc = (await t.entry.api.call('get', '/registers/gecol/records?sort=derive:procurement_contractor&limit=50')).body.items as { derived?: Record<string, { name?: string }> }[];
    const names = asc.map((r) => r.derived?.procurement_contractor?.name).filter((n): n is string => !!n);
    expect(names).toEqual([...names].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
    expect(asc.slice(names.length).every((r) => !r.derived?.procurement_contractor)).toBe(true);
  });
});

describe('derive store mode: the view right of the source register', () => {
  it('withholds the column from a caller without the view right of the source register and keeps it for one who has it', async () => {
    const mod = (await db.query(`SELECT module_key FROM register_definitions WHERE register_key = 'procurement'`)).rows[0]?.module_key as string | undefined;
    expect(mod).toBeTruthy();
    const rule = { key: 'sec_check', mode: 'store', enabled: true, target_register: 'gecol', source_register: 'procurement', source: 'pr_no', output: 'sec_check_pr' };
    await db.query(
      `INSERT INTO settings (key, value, description, updated_at) VALUES ('derive.rules', jsonb_build_object('rules', jsonb_build_array($1::jsonb)), 'derive rules', now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [JSON.stringify(rule)]);
    const cols = async (uid: string) => {
      await db.query('BEGIN');
      try {
        await db.query(`SELECT set_config('app.region_ids', '*', true)`);
        await db.query(`SELECT set_config('app.user_id', $1, true)`, [uid]);
        return (await db.query(`SELECT wf_actor_regions($1, 'view') IS NULL AS allowed, jsonb_array_length(derive_columns_for('gecol')) AS n`, [mod])).rows[0] as { allowed: boolean; n: number };
      } finally { await db.query('ROLLBACK'); }
    };
    const users = (await db.query(`SELECT id FROM users WHERE is_active LIMIT 80`)).rows as { id: string }[];
    let seenAllowed = 0;
    for (const u of users) {
      const r = await cols(u.id);
      expect(r.n).toBe(r.allowed ? 1 : 0);
      if (r.allowed) seenAllowed += 1;
    }
    expect(seenAllowed).toBeGreaterThan(0);
  });
});
