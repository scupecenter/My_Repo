import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';

/** Migration 9797 (Master decision 397, item 21): gates, PLC and initiation is one central PMO register,
 * two perspectives, mandatory project/plan/request/responsible/due linkage, no second register. */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
beforeEach(async () => {
  await db.query('SELECT pg_advisory_lock(770127)');
});
afterEach(async () => {
  await db.query('SELECT pg_advisory_unlock(770127)');
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('PMO unification gates-plc (9797)', () => {
  it('carries the mandatory linkage columns on the one central table(s)', async () => {
    const present = await db.query(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name IN ('pmo_stage_gate_decisions','pmo_stage_gate_definitions')`,
    );
    // On a carrier base that predates a table the guarded migration is a no-op for it;
    // once the carrier restacks on main the table exists and every linkage column must be there.
    for (const row of present.rows) {
      const c = await db.query(
        `SELECT column_name FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = $1
           AND column_name IN ('project_ref','plan_item_ref','pmo_request_ref','responsible_ref','due_date')`,
        [row.table_name],
      );
      expect(c.rows).toHaveLength(5);
    }
    // The steering-committee link rides the decisions register when it exists.
    if (present.rows.some((r: { table_name: string }) => r.table_name === 'pmo_stage_gate_decisions')) {
      const c = await db.query(
        `SELECT column_name FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'pmo_stage_gate_decisions'
           AND column_name = 'committee_decision_ref'`);
      expect(c.rows).toHaveLength(1);
    }
  });
  it('keeps the 9797 prisma migration and its db/sql mirror byte-identical', () => {
    const mig = readFileSync(
      join(__dirname, '..', 'prisma', 'migrations', '202701021626_pmo_unification_gates_plc', 'migration.sql'), 'utf8');
    const mirror = readFileSync(
      join(__dirname, '..', '..', '..', 'db', 'sql', '202701021626_pmo_unification_gates_plc.sql'), 'utf8');
    expect(mig).toBe(mirror);
  });

  it('enforces all-or-nothing linkage, the committee FK and the project-isolation policy', async () => {
    const present = await db.query(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'public'
         AND table_name IN ('pmo_stage_gate_decisions','pmo_stage_gate_definitions','plc22_initiation_decisions')`,
    );
    const names = present.rows.map((r: { table_name: string }) => r.table_name);
    // Same guarded-base rule as above: pre-gates base is a no-op; once the tables exist the
    // constraints and the policy must exist and bite.
    if (!names.includes('pmo_stage_gate_decisions') || !names.includes('pmo_stage_gate_definitions')) return;

    const cons = await db.query(
      `SELECT conname, contype FROM pg_constraint
       WHERE conrelid IN ('public.pmo_stage_gate_decisions'::regclass,
                          'public.pmo_stage_gate_definitions'::regclass)`,
    );
    const conNames = cons.rows.map((r: { conname: string }) => r.conname);
    expect(conNames).toContain('pmo_stage_gate_decisions_linkage_all_or_nothing');
    expect(conNames).toContain('pmo_stage_gate_definitions_linkage_all_or_nothing');

    // committee_decision_ref is a real uuid, FK-bound to the steering committee decision
    // register when it exists, else held NULL by the documented pending CHECK.
    const col = await db.query(
      `SELECT data_type FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'pmo_stage_gate_decisions'
         AND column_name = 'committee_decision_ref'`);
    expect(col.rows[0]?.data_type).toBe('uuid');
    if (names.includes('plc22_initiation_decisions')) {
      const fk = await db.query(
        `SELECT 1 FROM pg_constraint
         WHERE conname = 'pmo_stage_gate_decisions_committee_decision_fk' AND contype = 'f'
           AND conrelid = 'public.pmo_stage_gate_decisions'::regclass
           AND confrelid = 'public.plc22_initiation_decisions'::regclass`);
      expect(fk.rows).toHaveLength(1);
    } else {
      expect(conNames).toContain('pmo_stage_gate_decisions_committee_ref_pending');
    }

    // Project isolation: a RESTRICTIVE policy on both tables, keyed on project_ref through
    // the 9432 membership helper (narrows only, never widens).
    const pol = await db.query(
      `SELECT tablename, permissive, qual, with_check FROM pg_policies
       WHERE schemaname = 'public' AND policyname = 'pmo_gates_project_isolation'
         AND tablename IN ('pmo_stage_gate_decisions','pmo_stage_gate_definitions')`,
    );
    expect(pol.rows).toHaveLength(2);
    for (const row of pol.rows) {
      expect(row.permissive).toBe('RESTRICTIVE');
      expect(row.qual).toContain('project_ref');
      expect(row.with_check).toContain('project_ref');
    }
    const helper = await db.query(
      `SELECT to_regprocedure('public.app_project_visible(uuid)') AS fn`);
    if (helper.rows[0]?.fn) {
      // No actor in this session: an unknown project is not visible, an unlinked row is.
      const vis = await db.query(
        `SELECT public.app_project_visible(gen_random_uuid()) AS other,
                public.app_project_visible(NULL) AS unlinked`);
      expect(vis.rows[0].other).toBe(false);
      expect(vis.rows[0].unlinked).toBe(true);
      for (const row of pol.rows) expect(row.qual).toContain('app_project_visible');
    }

    // Behaviour: partial linkage is refused on both registers; a committee reference that
    // names no steering decision is refused; a legacy unlinked definition still inserts.
    const gateKey = `pmo21_probe_${Date.now()}`;
    await expect(db.query(
      `INSERT INTO public.pmo_stage_gate_definitions
         (gate_key, sequence, name_en, name_ar, project_ref)
       VALUES ($1, 99, 'PMO-21 probe', 'PMO-21 probe', gen_random_uuid()::text)`,
      [gateKey],
    )).rejects.toThrow(/linkage_all_or_nothing/);
    await db.query(
      `INSERT INTO public.pmo_stage_gate_definitions (gate_key, sequence, name_en, name_ar)
       VALUES ($1, 99, 'PMO-21 probe', 'PMO-21 probe')`,
      [gateKey],
    );
    try {
      await expect(db.query(
        `INSERT INTO public.pmo_stage_gate_decisions
           (gate_key, subject_kind, subject_id, round, decision, note, project_ref)
         VALUES ($1, 'project', gen_random_uuid(), 1, 'hold', 'pmo-21 partial linkage probe',
                 gen_random_uuid()::text)`,
        [gateKey],
      )).rejects.toThrow(/linkage_all_or_nothing/);
      await expect(db.query(
        `INSERT INTO public.pmo_stage_gate_decisions
           (gate_key, subject_kind, subject_id, round, decision, note,
            project_ref, plan_item_ref, pmo_request_ref, responsible_ref, due_date,
            committee_decision_ref)
         VALUES ($1, 'project', gen_random_uuid(), 1, 'hold', 'pmo-21 committee fk probe',
                 gen_random_uuid()::text, 'plan-1', 'req-1', 'user-1', CURRENT_DATE,
                 gen_random_uuid())`,
        [gateKey],
      )).rejects.toThrow(/committee_decision_fk|committee_ref_pending/);
    } finally {
      await db.query(
        `DELETE FROM public.pmo_stage_gate_definitions WHERE gate_key = $1`, [gateKey]);
    }
  });
});
