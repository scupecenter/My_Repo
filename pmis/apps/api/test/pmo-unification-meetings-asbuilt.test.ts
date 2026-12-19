import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { plainAdmin } from './wf-helpers';

/** Migration 12613 (Master decision 397, items 25+31): meetings and as-built are one central PMO register each,
 * two perspectives, mandatory project/plan/request/responsible/due linkage, no second register. */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
beforeEach(async () => {
  await db.query('SELECT pg_advisory_lock(770101)');
});
afterEach(async () => {
  await db.query('SELECT pg_advisory_unlock(770101)');
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('PMO unification meetings and as-built (12613)', () => {
  it('marks the register PMO-owned, one register, two perspectives', async () => {
    const d = await db.query(
      `SELECT register_key, rules->>'owner_unit' AS owner_unit,
              rules->'pmo_unification'->>'one_register' AS one_register,
              rules->'pmo_unification'->>'project_filtered_view' AS filtered
       FROM register_definitions WHERE register_key IN ('meetings','as_built') ORDER BY register_key`,
    );
    expect(d.rows).toHaveLength(2);
    for (const r of d.rows) {
      expect(r.owner_unit).toBe('PMO');
      expect(r.one_register).toBe('true');
      expect(r.filtered).toBe('true');
    }
  });

  it('seeds the mandatory linkage fields on the one register, every one required', async () => {
    const f = await db.query(
      `SELECT register_key, code, required FROM register_fields
       WHERE register_key IN ('meetings','as_built')
         AND code IN ('project_ref','plan_item_ref','pmo_request_ref','responsible_user','due_date')`,
    );
    expect(f.rows).toHaveLength(10);
    for (const r of f.rows) expect(r.required, `${r.register_key}.${r.code}`).toBe(true);
  });

  it('two perspectives on the one register: central PMO sees both projects, a project sees only its own, no leakage', async () => {
    const admin = await plainAdmin(app, db);
    const tag = `pmo12613${Date.now().toString(36)}`;
    const projA = `${tag}-A`;
    const projB = `${tag}-B`;
    const ids: Record<string, Record<string, string>> = {};
    await db.query('SET session_replication_role = replica'); // fixture rows: no row triggers
    try {
      for (const key of ['meetings', 'as_built']) {
        ids[key] = {};
        for (const proj of [projA, projB]) {
          const r = await db.query(
            `INSERT INTO register_records (entity_id, register_key, record_type, is_global, state, levels_required, data, created_at, updated_at)
             VALUES (gen_random_uuid(), $1, NULL, true, 'entry', 3, $2::jsonb, now(), now()) RETURNING id`,
            [key, JSON.stringify({
              title: `${tag} ${key} ${proj}`, project_ref: proj, plan_item_ref: `${tag}-plan`,
              pmo_request_ref: `${tag}-req`, responsible_user: admin.user.id, due_date: '2027-01-31',
            })],
          );
          ids[key][proj] = r.rows[0].id as string;
        }
      }
    } finally {
      await db.query('SET session_replication_role = DEFAULT');
    }
    try {
      for (const key of ['meetings', 'as_built']) {
        // central PMO perspective: both projects on the one register
        const central = await admin.api.call('get', `/registers/${key}/records?limit=50&q=${tag}`);
        expect(central.status, JSON.stringify(central.body)).toBe(200);
        const centralIds = (central.body.items as { id: string }[]).map((i) => i.id);
        expect(centralIds).toContain(ids[key][projA]);
        expect(centralIds).toContain(ids[key][projB]);
        // project perspective: only its own record, and the totals count only its own (no leakage in counts)
        for (const [mine, other] of [[projA, projB], [projB, projA]] as const) {
          const scoped = await admin.api.call('get', `/registers/${key}/records?limit=50&project_ref=${encodeURIComponent(mine)}`);
          expect(scoped.status, JSON.stringify(scoped.body)).toBe(200);
          const items = scoped.body.items as { id: string; data: Record<string, unknown> }[];
          expect(items.map((i) => i.id)).toEqual([ids[key][mine]]);
          expect(items[0]!.data.project_ref).toBe(mine);
          expect(scoped.body.counts).toEqual({ total: 1, filtered: 1 });
          // a single record of the other project is not visible from this project's perspective
          const leak = await admin.api.call('get', `/registers/${key}/records/${ids[key][other]}?project_ref=${encodeURIComponent(mine)}`);
          expect(leak.status).toBe(404);
          const own = await admin.api.call('get', `/registers/${key}/records/${ids[key][mine]}?project_ref=${encodeURIComponent(mine)}`);
          expect(own.status).toBe(200);
        }
      }
    } finally {
      await db.query('SET session_replication_role = replica');
      await db.query(`DELETE FROM register_records WHERE data ->> 'project_ref' IN ($1, $2)`, [projA, projB]);
      await db.query('SET session_replication_role = DEFAULT');
    }
  });
});
