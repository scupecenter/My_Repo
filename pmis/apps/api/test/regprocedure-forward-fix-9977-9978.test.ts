/**
 * Migrations 9977/9978: forward fixes for the to_regproc() signature probes
 * in the historical migrations 9670/9671/9674/9676 (9977, renumbered from
 * the colliding 12233 whose keeper is site_sign_logistics in #2506) and
 * 9799/9636 (9978). to_regproc() takes a bare name, so a signature probe
 * always returned NULL and the guarded branches never ran; the stored
 * functions must now carry to_regprocedure() and no to_regproc( at all.
 * The numbers sit in the late-binding 997x series so lexicographic
 * migration order runs them after the historical migrations they patch.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

const root = join(__dirname, '..', '..', '..');
const read = (name: string) => ({
  mig: readFileSync(join(__dirname, '..', 'prisma', 'migrations', name, 'migration.sql'), 'utf8'),
  mirror: readFileSync(join(root, 'db', 'sql', `${name}.sql`), 'utf8'),
});
const fix9977 = read('9977_pmo_regprocedure_forward_fix');
const fix9978 = read('9978_rollout_contract_regprocedure_forward_fix');
const registry = readFileSync(join(root, 'docs', 'reference', 'migration-reservations.md'), 'utf8');

const PATCHED = [
  'pmo_demand_intake_capacity(uuid,numeric)',
  'pmo_demand_accept_trg()',
  'pmo_gate_decision_notify(uuid)',
  'pmo_governance_one(text)',
  'pmo_governance_types_json()',
  'pmo_approval_areas_json()',
  'pmo_funding_quorum_check(uuid)',
  'rollout_emit_event(uuid,text)',
  'rollout_plan_decide(uuid,jsonb)',
  'rollout_plan_apply(uuid,jsonb)',
];

describe('regprocedure forward fixes (9977/9978)', () => {
  let db: PgClient;

  beforeAll(async () => {
    db = await superDb();
  }, 300000);

  afterAll(async () => {
    await db.end();
  });

  it('migrations and mirrors are identical and reserved', () => {
    expect(fix9977.mig).toBe(fix9977.mirror);
    expect(fix9978.mig).toBe(fix9978.mirror);
    expect(registry).toContain('| 9977 | pmo_regprocedure_forward_fix |');
    expect(registry).toContain('| 9978 | rollout_contract_regprocedure_forward_fix |');
  });

  it('the signature probe is to_regprocedure, never to_regproc', async () => {
    const r = await db.query(
      `SELECT to_regproc('public.pmo_automation_emit(text,jsonb)') AS bare,
              to_regprocedure('public.pmo_automation_emit(text,jsonb)') AS signature`,
    );
    expect(r.rows[0].bare).toBeNull();
    expect(r.rows[0].signature).not.toBeNull();
  });

  it('every patched stored function carries to_regprocedure and no to_regproc', async () => {
    for (const f of PATCHED) {
      const r = await db.query(
        `SELECT pg_get_functiondef(('public.' || $1)::regprocedure) AS def`,
        [f],
      );
      expect(r.rows[0].def, f).not.toContain('to_regproc(');
      if (f.startsWith('rollout_')) {
        expect(r.rows[0].def, f).toContain('to_regprocedure(');
      }
    }
  });

  it('the contract-amendment attach re-runs with the corrected probe', () => {
    expect(fix9978.mig).toContain(
      "to_regprocedure('public.approval_engine_attach(text)')",
    );
    expect(fix9978.mig).toContain("approval_engine_attach('contract_amendment')");
    expect(fix9978.mig).not.toContain("to_regproc('public.approval_engine_attach(text)')");
  });
});
