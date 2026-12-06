import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, startApp, superDb } from './helpers';
import { PROC, createRec, otherSite, patch, team } from './reg-helpers';

/**
 * Migration 4241 (I-3): typed relations, sub-records and record-level dependency scheduling with auto-shift and critical path.
 * No new register_records trigger: the auto-shift folds into reg_computed_apply() (patched in place, 0954 pattern), so the trigger
 * budget does not move. Mutations (reparent, shift) apply to entry/in_review rows only; an approved successor stops its subtree.
 */
const REGION = 7;
let app: NestExpressApplication;
let db: PgClient;
let adminId: string;
type J = Record<string, any>;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
});
afterAll(async () => {
  await db.query(`UPDATE register_links SET link_type = 'relates_to', reverse_label = NULL WHERE register_key = 'issues' AND field_code = 'risk_entity_id'`);
  await db.end();
  await app.close();
});

describe('typed links, sub-records and dependencies (4241)', () => {
  it('types a link, shows it forward and reverse, and refuses an unknown type', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    try {
      const fails = async (run: () => Promise<unknown>) => {
        await db.query('SAVEPOINT s');
        await expect(run()).rejects.toThrow(/./);
        await db.query('ROLLBACK TO s');
      };
      await fails(() => db.query(`SELECT register_link_type_save('issues', 'risk_entity_id', 'teleports', NULL, 'test type')`));
      const saved = (await db.query(`SELECT register_link_type_save('issues', 'risk_entity_id', 'blocks', 'is blocked by', 'test type') AS j`)).rows[0].j as J;
      expect(saved.link_type).toBe('blocks');
      const links = (await db.query(`SELECT register_links_of('issues') AS j`)).rows[0].j as J[];
      expect(links.find((l) => l.field === 'risk_entity_id')).toMatchObject({ link_type: 'blocks', reverse_label: 'is blocked by' });

      const site = (await db.query(`SELECT id FROM sites WHERE region_id = $1 ORDER BY created_at DESC LIMIT 1`, [REGION])).rows[0];
      const ins = (key: string, data: Record<string, unknown>) => db.query(
        `INSERT INTO register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
         VALUES (gen_random_uuid(), $1, $2, $3, false, true, 'approved', 1, 3, 0, $4, $5::jsonb) RETURNING id, entity_id`,
        [key, site.id, REGION, adminId, JSON.stringify(data)]);
      const risk = (await ins('risks', { code: 'RSK-1' })).rows[0];
      const issue = (await ins('issues', { code: 'ISS-1', risk_entity_id: risk.entity_id })).rows[0];
      const fwd = (await db.query(`SELECT * FROM record_related_typed('issues', $1::uuid)`, [issue.entity_id])).rows;
      expect(fwd).toHaveLength(1);
      expect(fwd[0]).toMatchObject({ other_register: 'risks', link_type: 'blocks', direction: 'forward' });
      const rev = (await db.query(`SELECT * FROM record_related_typed('risks', $1::uuid)`, [risk.entity_id])).rows;
      expect(rev).toHaveLength(1);
      expect(rev[0]).toMatchObject({ other_register: 'issues', link_type: 'blocks', direction: 'reverse' });
      await db.query('ROLLBACK');
    } catch (e) {
      await db.query('ROLLBACK');
      throw e;
    }
  });

  it('nests records, refuses cycles and cross-site parents, shifts successors and reports the critical path', async () => {
    const t = await team(app, db, 'procurement', 'procurement', REGION);
    const a = await createRec(t, { ...PROC, pr_no: 'PR-DEP-A', pr_date: '2026-01-05' });
    const b = await createRec(t, { ...PROC, pr_no: 'PR-DEP-B', pr_date: '2026-01-10' });
    const c = await createRec(t, { ...PROC, pr_no: 'PR-DEP-C', pr_date: '2026-01-15' });
    const other = await otherSite(db, t);
    const far = await createRec(other, { ...PROC, pr_no: 'PR-DEP-FAR', pr_date: '2026-01-05' });

    await db.query('BEGIN');
    await beginAs(db, adminId);
    const depAB = { id: '' };
    const depBC = { id: '' };
    try {
      const fails = async (run: () => Promise<unknown>) => {
        await db.query('SAVEPOINT s');
        await expect(run()).rejects.toThrow(/./);
        await db.query('ROLLBACK TO s');
      };
      // sub-records
      const parented = (await db.query(`SELECT record_set_parent($1::uuid, $2::uuid, 'test nesting') AS j`, [b.id, a.entity_id])).rows[0].j as J;
      expect(parented.parent_entity_id).toBe(a.entity_id);
      const kids = (await db.query(`SELECT * FROM record_children($1::uuid)`, [a.entity_id])).rows;
      expect(kids.map((r: J) => r.entity_id)).toContain(b.entity_id);
      const ancs = (await db.query(`SELECT * FROM record_ancestors($1::uuid)`, [b.entity_id])).rows;
      expect(ancs).toHaveLength(1);
      expect(ancs[0].entity_id).toBe(a.entity_id);
      await fails(() => db.query(`SELECT record_set_parent($1::uuid, $2::uuid, 'cycle')`, [a.id, b.entity_id]));
      await fails(() => db.query(`SELECT record_set_parent($1::uuid, $2::uuid, 'other site')`, [far.id, a.entity_id]));
      // dependencies: A -pr_date+2d-> B, B -pr_date+3d-> C
      depAB.id = (await db.query(`SELECT record_dependency_save(NULL::uuid, $1::uuid, $2::uuid, 'pr_date', 'pr_date', 2, 'test deps') AS j`, [a.entity_id, b.entity_id])).rows[0].j.id as string;
      depBC.id = (await db.query(`SELECT record_dependency_save(NULL::uuid, $1::uuid, $2::uuid, 'pr_date', 'pr_date', 3, 'test deps') AS j`, [b.entity_id, c.entity_id])).rows[0].j.id as string;
      await fails(() => db.query(`SELECT record_dependency_save(NULL::uuid, $1::uuid, $2::uuid, 'pr_date', 'pr_date', 0, 'cycle')`, [c.entity_id, a.entity_id]));
      await fails(() => db.query(`SELECT record_dependency_save(NULL::uuid, $1::uuid, $2::uuid, 'pr_date', 'pr_date', 0, 'self')`, [a.entity_id, a.entity_id]));
      await db.query('COMMIT');
    } catch (e) {
      await db.query('ROLLBACK');
      throw e;
    }

    // move A by +10 days: B becomes A+2d, C becomes B+3d
    const moved = await patch(t.entry.api, 'procurement', a.id, a.version, { data: { pr_date: '2026-01-15' } });
    expect(moved.status).toBe(200);
    const dates = async () => {
      const r = await db.query(`SELECT entity_id, data ->> 'pr_date' AS d FROM register_records WHERE id IN ($1, $2, $3)`, [a.id, b.id, c.id]);
      return Object.fromEntries(r.rows.map((x: J) => [x.entity_id, x.d]));
    };
    const after = await dates();
    expect(after[a.entity_id]).toBe('2026-01-15');
    expect(after[b.entity_id]).toBe('2026-01-17');
    expect(after[c.entity_id]).toBe('2026-01-20');

    const cp = (await db.query(`SELECT record_critical_path('procurement', $1::uuid) AS j`, [t.site.id])).rows[0].j as J;
    expect(cp.total_days).toBe(5);
    expect((cp.path as J[]).map((p) => p.entity_id)).toEqual([a.entity_id, b.entity_id, c.entity_id]);

    await db.query(`SELECT record_dependency_delete($1::uuid, 'test cleanup')`, [depBC.id]);
    const cp2 = (await db.query(`SELECT record_critical_path('procurement', $1::uuid) AS j`, [t.site.id])).rows[0].j as J;
    expect(cp2.total_days).toBe(2);
    await db.query(`DELETE FROM record_dependencies WHERE id = $1`, [depAB.id]);
  });
});
