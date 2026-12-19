import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, loggedIn, makeAdmin, startApp, superDb } from './helpers';
import { actor } from './wf-helpers';

/** LH-7 (migration 1192): stored roll-ups over a declared register link. */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.query(`DELETE FROM rollup_defs WHERE code LIKE 'test_ru_%'`);
  await db.end();
});

const body = (k: { source_register: string; link_field: string }, extra: Record<string, unknown> = {}) => ({
  reason: 'test roll-up', name_en: 'Test roll-up', source_register: k.source_register, link_field: k.link_field, agg: 'count', ...extra,
});

describe('stored roll-ups', () => {
  it('a person without the admin right cannot read or save', async () => {
    const a = await actor(app, db, { grants: [['sites', 'view']] });
    expect((await a.api.call('get', '/settings/rollups')).status).toBe(403);
    expect((await a.api.call('put', '/settings/rollups/test_ru_none', { reason: 'test no right', name_en: 'X1', source_register: 'a', link_field: 'b', agg: 'count' })).status).toBe(403);
  });

  it('refuses a link that is not declared and unknown fields, and a function that needs a field', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const bad = await api.call('put', '/settings/rollups/test_ru_bad', body({ source_register: 'nope', link_field: 'nope' }));
    expect(bad.status).toBe(422);
    const links = (await api.call('get', '/settings/rollups')).body.links;
    if (!links.length) return;
    const noField = await api.call('put', '/settings/rollups/test_ru_nofield', body(links[0], { agg: 'sum' }));
    expect(noField.status).toBe(422);
  });

  it('stores the count of linked records, queues a change and refreshes it, and audits the save', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const links = (await api.call('get', '/settings/rollups')).body.links;
    if (!links.length) return;
    const k = links[0];
    const r = await api.call('put', '/settings/rollups/test_ru_count', body(k));
    expect(r.status).toBe(200);
    expect(r.body.host_register).toBe(k.host_register);
    const want = await db.query(
      `SELECT x.data ->> $2 AS host, count(*)::int AS n FROM (SELECT DISTINCT ON (s.entity_id) s.* FROM register_records s WHERE s.register_key = $1 AND s.state <> 'voided' AND s.voided_at IS NULL
         ORDER BY s.entity_id, s.is_current DESC, s.version_no DESC) x
        WHERE x.state = 'approved' AND (x.data ->> $2) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' GROUP BY 1 LIMIT 5`,
      [k.source_register, k.link_field],
    );
    for (const w of want.rows) {
      const have = await db.query(`SELECT value FROM rollup_values WHERE def_code = 'test_ru_count' AND host_entity = $1::uuid`, [w.host]);
      expect(Number(have.rows[0]?.value ?? 0)).toBe(w.n);
    }
    const au = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'rollup_def_create' AND entity_id = 'test_ru_count'`);
    expect(au.rows[0].n).toBeGreaterThanOrEqual(1);
    // rollup_refresh needs the verified 'notification_policy' job context (security-audit gate in 1192); the superuser test session names it with the plain setting (legacy path).
    await db.query(`SELECT set_config('app.job_name', 'notification_policy', false)`);
    const q = await db.query(`SELECT rollup_refresh(NULL, 10) AS n`);
    expect(typeof q.rows[0].n).toBe('number');
    await db.query(`SELECT set_config('app.job_name', '', false)`);
  });

  it('the values reader needs a signed-in person or a signed job (auditor)', async () => {
    await expect(db.query(`SELECT rollup_values_for('{}'::uuid[])`)).rejects.toMatchObject({ code: '42501' });
  });

  it('the app role cannot call rollup_refresh without the verified job context (1192 gate)', async () => {
    const u = await makeAdmin(db);
    await db.query('BEGIN');
    try {
      await beginAs(db, u.id);
      await db.query('SET LOCAL SESSION AUTHORIZATION sham_app');
      await db.query('SAVEPOINT ru_gate_1');
      await expect(db.query(`SELECT rollup_refresh(NULL, 10)`)).rejects.toThrow(/not the notification_policy job/);
      await db.query('ROLLBACK TO SAVEPOINT ru_gate_1');
      // a plain setting does not stand in for the signed context
      await db.query(`SELECT set_config('app.job_name', 'notification_policy', false)`);
      await db.query('SAVEPOINT ru_gate_2');
      await expect(db.query(`SELECT rollup_refresh(NULL, 10)`)).rejects.toThrow(/not the notification_policy job/);
      await db.query('ROLLBACK TO SAVEPOINT ru_gate_2');
      // the read path (rollup_values_for -> rollup_refresh_run) needs no job context
      await db.query(`SELECT set_config('app.job_name', '', false)`);
      expect((await db.query(`SELECT rollup_values_for('{}'::uuid[]) AS j`)).rows[0].j).toEqual({});
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('keeps the stored tables out of reach of the app role', async () => {
    const g = await db.query(`SELECT has_table_privilege('pmis_app', 'rollup_values', 'INSERT') AS w`);
    expect(g.rows[0].w).toBe(false);
  });
});

describe('roll-up list values (migration 1198)', () => {
  it('offers the column and sorts by it, no value last', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const links = (await api.call('get', '/settings/rollups')).body.links;
    if (!links.length) return;
    const k = links[0];
    expect((await api.call('put', '/settings/rollups/test_ru_list', body(k))).status).toBe(200);
    const defs = await api.call('get', '/registers');
    const host = defs.body.items.find((d: { register_key: string }) => d.register_key === k.host_register);
    expect(host.rollups.map((r: { code: string }) => r.code)).toContain('test_ru_list');
    const asc = await api.call('get', `/registers/${k.host_register}/records?sort=rollup:test_ru_list&limit=50`);
    expect(asc.status).toBe(200);
    const vals = asc.body.items.map((r: { derived?: Record<string, { value?: unknown }> }) => r.derived?.test_ru_list?.value);
    const nums = vals.filter((v: unknown) => v != null).map(Number);
    expect(nums).toEqual([...nums].sort((a, b) => a - b));
    expect(vals.slice(nums.length).every((v: unknown) => v == null)).toBe(true);
    expect((await api.call('get', `/registers/${k.host_register}/records?sort=-rollup:test_ru_list&limit=50`)).status).toBe(200);
  });

  it('leaves a roll-up out for a person who may not read the source register', async () => {
    const admin = await loggedIn(app, await makeAdmin(db));
    const links = (await admin.call('get', '/settings/rollups')).body.links;
    if (!links.length) return;
    const k = links[0];
    await admin.call('put', '/settings/rollups/test_ru_list', body(k));
    const a = await actor(app, db, { grants: [['sites', 'view']] });
    const defs = await a.api.call('get', '/registers');
    const host = (defs.body.items ?? []).find((d: { register_key: string }) => d.register_key === k.host_register);
    if (!host) return;
    expect((host.rollups ?? []).map((r: { code: string }) => r.code)).not.toContain('test_ru_list');
  });
});
