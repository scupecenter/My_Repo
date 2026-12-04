import { randomUUID } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assign, makeAdmin, makeRole, makeUser, superDb } from './helpers';
import { makeSite } from './wf-helpers';

/** GR-7c part (b), migrations 3824 / 3825 on the real database: the refusal at the approve level, the OFF switch, the PO / WO amount, the delegator limit. */
let db: PgClient;
let site: string;
let approver: string;
let other: string;
let roleCode: string;
const R = 7;

const setSwitch = (on: boolean) => db.query(`INSERT INTO settings (key, value, description, updated_at) VALUES ('approval_limits', $1::jsonb, 't', now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [JSON.stringify({ enabled: on })]);
const limit = (scope: string, from: number, to: number | null, over: Record<string, string>) =>
  db.query(
    `INSERT INTO register_records (entity_id, register_key, is_global, region_id, state, current_level, levels_required, path_frozen_at, level_round, is_current, data, created_by)
     VALUES (gen_random_uuid(), 'approval_limits', true, NULL, 'approved', 2, 2, now(), 1, true, $1::jsonb, $2)`,
    [JSON.stringify({ limit_scope: scope, amount_from: String(from), amount_to: to === null ? '' : String(to), ...over }), approver],
  );
const rec = async (key: string, data: Record<string, string>): Promise<string> =>
  (await db.query(
    `INSERT INTO register_records (entity_id, register_key, site_id, region_id, state, current_level, levels_required, path_frozen_at, level_round, data, created_by)
     VALUES (gen_random_uuid(), $1, $2, $3, 'in_approval', 2, 2, now(), 1, $4::jsonb, $5) RETURNING id`,
    [key, site, R, JSON.stringify(data), approver],
  )).rows[0].id as string;
const act = async (record: string, user: string, level = 2): Promise<string | null> => {
  await db.query('SAVEPOINT s');
  try {
    await db.query(`INSERT INTO register_level_actors (record_id, level, user_id, how) VALUES ($1, $2, $3, 'acted')`, [record, level, user]);
    await db.query('RELEASE SAVEPOINT s');
    return null;
  } catch (e) {
    await db.query('ROLLBACK TO SAVEPOINT s');
    return (e as Error).message;
  }
};

beforeAll(async () => {
  db = await superDb();
  site = (await makeSite(db, R, { prefix: 'AL' })).id;
  approver = (await makeUser(db, { assigned: true })).id;
  other = (await makeUser(db, { assigned: true })).id;
  roleCode = `FIN_${randomUUID().slice(0, 6)}`;
  await makeRole(db, { code: roleCode });
  await assign(db, approver, roleCode);
  await db.query('BEGIN');
});
afterAll(async () => {
  await db.query('ROLLBACK');
  await db.end();
});

describe('approval limits on the database', () => {
  it('refuses an amount above the band for a person who is not named, and allows the named role', async () => {
    await setSwitch(true);
    await limit('Invoice', 1000, 50000, { approver_role: roleCode });
    const inv = await rec('invoices', { amount: '20000' });
    expect(await act(inv, other)).toContain('approval_limit_exceeded');
    expect(await act(inv, approver)).toBeNull();
  });

  it('does not refuse an amount that no band covers, or an entry level act', async () => {
    const small = await rec('invoices', { amount: '10' });
    expect(await act(small, other)).toBeNull();
    const big = await rec('invoices', { amount: '20000' });
    expect(await act(big, other, 1)).toBeNull();
  });

  it('refuses nothing while the switch is OFF', async () => {
    await setSwitch(false);
    const inv = await rec('invoices', { amount: '20000' });
    expect(await act(inv, other)).toBeNull();
    await setSwitch(true);
  });

  it('judges an Advance by requested_amount', async () => {
    await limit('Advance', 0, 5000, { approver_user: approver });
    const adv = await rec('financial_advances', { requested_amount: '3000' });
    expect(await act(adv, other)).toContain('approval_limit_exceeded');
    expect(await act(adv, approver)).toBeNull();
  });

  it('judges a PO and a WO by po_wo_amount, and does not limit a PO / WO without an amount', async () => {
    await limit('PO', 0, 9000, { approver_user: approver });
    await limit('WO', 0, 9000, { approver_user: approver });
    const po = await rec('procurement', { po_wo_no: 'PO-1', po_wo_amount: '4000' });
    const wo = await rec('procurement', { po_wo_no: 'WO-1', po_wo_amount: '4000' });
    const none = await rec('procurement', { po_wo_no: 'PO-2' });
    expect(await act(po, other)).toContain('approval_limit_exceeded');
    expect(await act(wo, other)).toContain('approval_limit_exceeded');
    expect(await act(none, other)).toBeNull();
    expect(await act(po, approver)).toBeNull();
  });

  it('applies the delegator limit to a person acting under a delegation', async () => {
    const admin = (await makeAdmin(db)).id;
    await db.query(
      `INSERT INTO delegations (from_user_id, target_kind, target_user_id, is_full, all_regions, valid_from) VALUES ($1, 'user', $2, true, true, now() - interval '1 day')`,
      [admin, other],
    );
    await limit('Invoice', 60000, 90000, { approver_user: admin });
    const inv = await rec('invoices', { amount: '70000' });
    expect(await act(inv, other)).toBeNull(); // the delegator is named
    const inv2 = await rec('invoices', { amount: '95000' });
    await limit('Invoice', 90001, null, { approver_user: approver });
    expect(await act(inv2, other)).toContain('approval_limit_exceeded'); // the delegator is not named for this band
  });
});
