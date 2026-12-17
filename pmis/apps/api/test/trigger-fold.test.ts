import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/**
 * Migration 1369 folds three register_records triggers into their neighbours (the budget of docs/ops/trigger-budget.json). The behaviours themselves are proven by their own suites,
 * which run against the folded functions: auto numbers (register-columns.test.ts), the field trip notices trip_vehicle_issued and trip_advance_issued (field-trips.test.ts), the
 * HLC-ready notice of an approved procurement record (hlc-procurement.test.ts), the contractors approval (company-onboarding.test.ts). This suite proves the fold itself.
 */
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

const trig = async (name: string): Promise<{ n: number; def: string }[]> =>
  (await db.query(`SELECT 1 AS n, pg_get_triggerdef(t.oid) AS def FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid WHERE c.relname = 'register_records' AND t.tgname = $1 AND NOT t.tgisinternal`, [name])).rows;
const src = async (fn: string): Promise<string> => (await db.query(`SELECT prosrc FROM pg_proc WHERE proname = $1 AND pronamespace = 'public'::regnamespace`, [fn])).rows[0]?.prosrc ?? '';

describe('register_records trigger fold (1369)', () => {
  it('has no trigger and no function left for the three folded rules', async () => {
    for (const t of ['register_records_autonum', 'z_field_trip_issued_notify', 'z_proc_hlc_ready_notify']) expect(await trig(t)).toHaveLength(0);
    for (const f of ['reg_autonum_apply', 'field_trip_issued_notify', 'proc_hlc_ready_notify']) expect(await src(f)).toBe('');
  });

  it('keeps the hosts on the same events, with the folded rule inside', async () => {
    const computed = await trig('register_records_computed');
    expect(computed[0]!.def).toMatch(/BEFORE INSERT OR UPDATE OF data/);
    expect(await src('reg_computed_apply')).toContain(`TG_OP = 'INSERT'`);
    expect(await src('reg_computed_apply')).toContain('reg_autonum_next');
    const fa = await trig('z_fa_after');
    expect(fa[0]!.def).toMatch(/AFTER UPDATE OF state/);
    expect(await src('fa_after')).toContain('trip_vehicle_issued');
    expect(await src('fa_after')).toContain('trip_advance_issued');
    const p4b = await trig('z_p4b_contractors_on_approved');
    expect(p4b[0]!.def).toMatch(/AFTER UPDATE OF state/);
    expect(p4b[0]!.def).toContain(`'approved'`);
    // 4216: the HLC notice text moved into the generic ready-notice applier; the contractors host calls it for every other register.
    expect(await src('p4b_contractors_on_approved')).toContain('reg_ready_notify_apply');
    expect(await src('reg_ready_notify_apply')).toContain('Procurement approved: HLC execution data can be entered');
    expect(await src('p4b_contractors_on_approved')).toContain('5131 (F6): the first approved procurement record of a site'); // the F6 ready-notify of the other procurement-linked registers, folded the same way (no new trigger)
  });

  it('keeps the hosts as definer functions, with the owner they had', async () => {
    const r = await db.query(
      `SELECT p.proname, pg_get_userbyid(p.proowner) AS owner, p.prosecdef
         FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('reg_computed_apply', 'fa_after', 'p4b_contractors_on_approved')`,
    );
    expect(r.rows).toHaveLength(3);
    for (const x of r.rows) expect(x).toMatchObject({ owner: 'sham_definer', prosecdef: true });
  });
});
