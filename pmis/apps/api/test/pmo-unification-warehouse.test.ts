import { randomBytes } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, makeUser, startApp, superDb } from './helpers';
import { addAssignment } from './wf-helpers';

/** Migration 12614 (Master decision 397, items 7+8+9): warehouse, movement and stocktake are the
 * three document families of ONE central PMO register ('warehouse'), two perspectives, mandatory
 * project/plan/request/responsible/due linkage, project-restricted isolation, no second register. */
const TAG = randomBytes(3).toString('hex').toUpperCase();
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

describe('PMO unification warehouse, movement and stocktake (12614)', () => {
  it('marks the one register PMO-owned, with the three records and their mandatory fields', async () => {
    const d = await db.query(
      `SELECT register_key, rules->>'owner_unit' AS owner_unit,
              rules->'pmo_unification'->>'one_register' AS one_register,
              rules->'pmo_unification'->>'project_filtered_view' AS filtered,
              rules->'pmo_unification'->'mandatory_fields' AS mandatory,
              rules->'pmo_unification'->'records' AS records
       FROM register_definitions WHERE register_key IN ('warehouse') ORDER BY register_key`,
    );
    expect(d.rows).toHaveLength(1);
    for (const r of d.rows) {
      expect(r.owner_unit).toBe('PMO');
      expect(r.one_register).toBe('true');
      expect(r.filtered).toBe('true');
      expect(r.mandatory).toEqual([
        'project_ref',
        'plan_item_ref',
        'pmo_request_ref',
        'responsible_user',
        'due_date',
      ]);
      expect(Object.keys(r.records).sort()).toEqual(['movement', 'stocktake', 'warehouse']);
      expect(r.records.warehouse.record_types).toEqual(['pl', 'open']);
      expect(r.records.movement.record_types).toEqual(['te_dn', 'cw_dn', 'te_rn', 'cw_rn']);
      expect(r.records.stocktake.record_types).toEqual(['adj']);
    }
  });

  it('seeds the linkage fields as required, with the project in the list', async () => {
    const f = await db.query(
      `SELECT code, required, in_list FROM register_fields
       WHERE register_key = 'warehouse'
         AND code IN ('project_ref','plan_item_ref','pmo_request_ref','responsible_user','due_date',
                      'movement_source_ref','movement_destination_ref','stocktake_ref')
       ORDER BY sort_order`,
    );
    expect(f.rows.map((r) => r.code)).toEqual([
      'project_ref',
      'plan_item_ref',
      'pmo_request_ref',
      'responsible_user',
      'due_date',
      'movement_source_ref',
      'movement_destination_ref',
      'stocktake_ref',
    ]);
    for (const r of f.rows.slice(0, 5)) expect(r.required, r.code).toBe(true);
    expect(f.rows[0].in_list).toBe(true);
  });

  it('keeps the table linkage all-or-nothing (CHECK) and isolates the three tables (RESTRICTIVE policy)', async () => {
    const c = await db.query(
      `SELECT conname FROM pg_constraint
        WHERE conname = 'wh_movements_pmo_linkage_ck' AND conrelid = 'public.wh_movements'::regclass`,
    );
    expect(c.rows).toHaveLength(1);
    const p = await db.query(
      `SELECT tablename, permissive FROM pg_policies
        WHERE policyname = 'pmo_project_isolation'
          AND tablename IN ('wh_movements', 'wh_movement_lines', 'register_records')
        ORDER BY tablename`,
    );
    expect(p.rows.map((r) => r.tablename)).toEqual([
      'register_records',
      'wh_movement_lines',
      'wh_movements',
    ]);
    for (const r of p.rows) expect(r.permissive).toBe('RESTRICTIVE');
    // A partial linkage (project only) is refused by the CHECK, never stored half-linked.
    await expect(
      db.query(
        `INSERT INTO wh_movements (entity_id, record_id, record_type, kind, status, is_global, project_ref)
         VALUES (gen_random_uuid(), gen_random_uuid(), 'adj', 'adjustment', 'pending', true, $1)`,
        [`ZW${TAG}PARTIAL`],
      ),
    ).rejects.toMatchObject({ code: '23514' });
  });

  it('isolates two projects: a member sees their movement and stocktake only, PMO admin sees both', async () => {
    const member = (await makeUser(db)).id;
    const outsider = (await makeUser(db)).id;
    const adminId = (await makeAdmin(db)).id;
    // All-regions assignments, so the region policies let them reach the project policy under test.
    await addAssignment(db, member, { grants: [['warehouse', 'view']] });
    await addAssignment(db, outsider, { grants: [['warehouse', 'view']] });
    const projectA = (
      await db.query(`INSERT INTO projects (code, name_en) VALUES ($1, 'pmo warehouse A') RETURNING id`, [
        `ZW${TAG}A`,
      ])
    ).rows[0].id as string;
    const projectB = (
      await db.query(`INSERT INTO projects (code, name_en) VALUES ($1, 'pmo warehouse B') RETURNING id`, [
        `ZW${TAG}B`,
      ])
    ).rows[0].id as string;
    const codeA = `ZW${TAG}A`;
    const codeB = `ZW${TAG}B`;
    await db.query(`INSERT INTO project_members (project_id, user_id) VALUES ($1, $2)`, [projectA, member]);
    const mkSite = async (code: string, project: string) =>
      (
        await db.query(
          `INSERT INTO sites (site_code, name, region_id, workflow_version_id, project_id, updated_at)
           SELECT $1, $1, 1, id, $2, now() FROM workflow_definitions WHERE version = 1 RETURNING id`,
          [`ZZ-PMO-WH-${TAG}-${code}`, project],
        )
      ).rows[0].id as string;
    const siteA = await mkSite('A', projectA);
    const siteB = await mkSite('B', projectB);
    const item = (
      await db.query(
        `INSERT INTO warehouse_items (item_code, item_group, name, unit) VALUES ($1, 'CW', $2, 'pcs') RETURNING id`,
        [`ZW${TAG}`, `PMO isolation item ${TAG}`],
      )
    ).rows[0].id as string;

    const movementIds: string[] = [];
    const recordIds: string[] = [];
    const seed = async (
      recordType: string,
      kind: string,
      site: string | null,
      projectCode: string,
      stocktakeRef: string | null,
    ) => {
      const data = {
        doc_no: `PMO-${TAG}-${recordType}-${projectCode}`,
        doc_date: '2026-12-19',
        project_ref: projectCode,
        plan_item_ref: `PLAN-${TAG}`,
        pmo_request_ref: `REQ-${TAG}`,
        responsible_user: member,
        due_date: '2027-01-31',
        movement_source_ref: 'warehouse',
        movement_destination_ref: site ?? 'warehouse',
        stocktake_ref: stocktakeRef,
      };
      const rec = (
        await db.query(
          `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, is_global, levels_required, data, custom, created_by, level_opened_at)
           VALUES (gen_random_uuid(), 'warehouse', $1, $2, $3, $4, 1, $5::jsonb, '{}'::jsonb, $6, now())
           RETURNING id, entity_id`,
          [recordType, site, site ? 1 : null, site === null, JSON.stringify(data), member],
        )
      ).rows[0];
      recordIds.push(rec.id as string);
      const mv = (
        await db.query(
          `INSERT INTO wh_movements (entity_id, record_id, record_type, kind, status, site_id, region_id, is_global,
                                     project_ref, plan_item_ref, pmo_request_ref, responsible_user, due_date,
                                     movement_source_ref, movement_destination_ref, stocktake_ref, created_by)
           VALUES ($1, $2, $3, $4, 'pending', $5, $6, $7, $8, $9, $10, $11, '2027-01-31', 'warehouse', $12, $13, $11)
           RETURNING id`,
          [
            rec.entity_id,
            rec.id,
            recordType,
            kind,
            site,
            site ? 1 : null,
            site === null,
            projectCode,
            `PLAN-${TAG}`,
            `REQ-${TAG}`,
            member,
            site ?? 'warehouse',
            stocktakeRef,
          ],
        )
      ).rows[0];
      movementIds.push(mv.id as string);
      await db.query(
        `INSERT INTO wh_movement_lines (movement_id, item_id, qty, sort_order) VALUES ($1, $2, 1, 0)`,
        [mv.id, item],
      );
      return mv.id as string;
    };
    // Movement (DN to the project site) and stocktake (global ADJ) for each of the two projects.
    const moveA = await seed('te_dn', 'issue', siteA, codeA, null);
    const moveB = await seed('te_dn', 'issue', siteB, codeB, null);
    const countA = await seed('adj', 'adjustment', null, codeA, `ST-${TAG}-A`);
    const countB = await seed('adj', 'adjustment', null, codeB, `ST-${TAG}-B`);

    const prev = await db.query(`SELECT value FROM settings WHERE key = 'multi_project.config'`);
    const had = prev.rowCount === 1;
    const before = prev.rows[0]?.value ?? null;
    const seenAs = async (userId: string) => {
      await db.query('BEGIN');
      try {
        await beginAs(db, userId);
        await db.query('SET LOCAL ROLE sham_app');
        const mv = await db.query(
          `SELECT id FROM wh_movements WHERE id = ANY($1::uuid[]) ORDER BY project_ref, kind`,
          [movementIds],
        );
        const lines = await db.query(
          `SELECT movement_id FROM wh_movement_lines WHERE movement_id = ANY($1::uuid[]) ORDER BY movement_id`,
          [movementIds],
        );
        return {
          movements: mv.rows.map((r) => r.id as string),
          lines: lines.rows.map((r) => r.movement_id as string).sort(),
        };
      } finally {
        await db.query('ROLLBACK');
      }
    };
    // One suite at a time may change multi_project.config on the shared database (770601).
    await db.query('SELECT pg_advisory_lock(770601)');
    try {
      await db.query(
        `INSERT INTO settings (key, value, description, updated_at)
         VALUES ('multi_project.config', '{"enabled":true,"isolation":true}'::jsonb, 'test', now())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      );
      const asMember = await seenAs(member);
      expect(asMember.movements.sort()).toEqual([countA, moveA].sort());
      expect(asMember.lines).toEqual([countA, moveA].sort());
      const asOutsider = await seenAs(outsider);
      expect(asOutsider.movements).toEqual([]);
      expect(asOutsider.lines).toEqual([]);
      const asAdmin = await seenAs(adminId);
      expect(asAdmin.movements.sort()).toEqual([countA, countB, moveA, moveB].sort());
      expect(asAdmin.lines).toEqual([countA, countB, moveA, moveB].sort());
    } finally {
      if (had) {
        await db.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'multi_project.config'`, [
          JSON.stringify(before),
        ]);
      } else {
        await db.query(`DELETE FROM settings WHERE key = 'multi_project.config'`);
      }
      await db.query('SELECT pg_advisory_unlock(770601)');
      await db.query(`DELETE FROM wh_movement_lines WHERE movement_id = ANY($1::uuid[])`, [movementIds]);
      await db.query(`DELETE FROM wh_movements WHERE id = ANY($1::uuid[])`, [movementIds]);
      await db.query(`DELETE FROM register_records WHERE id = ANY($1::uuid[])`, [recordIds]);
      await db.query(`DELETE FROM warehouse_items WHERE id = $1`, [item]);
      await db.query(`DELETE FROM sites WHERE id = ANY($1::uuid[])`, [[siteA, siteB]]);
      await db.query(`DELETE FROM project_members WHERE project_id = ANY($1::uuid[])`, [[projectA, projectB]]);
      await db.query(`DELETE FROM projects WHERE id = ANY($1::uuid[])`, [[projectA, projectB]]);
    }
  });
});
