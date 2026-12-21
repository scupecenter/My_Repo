import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeUser, superDb } from './helpers';

/** Migration 4731: contract_and_end_reminders(). Off by default; the two keys sit inside expiry.radar and are edited on the Expiry radar
 *  settings screen. The enabled paths notice the right person once per lead step (dedupe in contractor_alerts_sent). Needs a database.
 *  Everything runs in one transaction that is rolled back, so the shared database keeps the seeded off state. */
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
  // Migration 4731 doors contract_and_end_reminders behind a signed context: this suite calls it as the expiry_radar job.
  await db.query('BEGIN');
  await beginAs(db, null, { via: 'job', jobName: 'expiry_radar' });
});
afterAll(async () => {
  await db.query('ROLLBACK');
  await db.end();
});

const notices = async (u: string): Promise<{ title: string; body: string; link: string; channel: string }[]> =>
  (await db.query(`SELECT title, body, link, channel::text AS channel FROM notifications WHERE kind = 'expiry_radar' AND user_id = $1 ORDER BY created_at, title`, [u])).rows;
const setKey = async (key: string, value: unknown): Promise<void> => {
  await db.query(`UPDATE settings SET value = jsonb_set(jsonb_set(value, '{enabled}', 'true'::jsonb), ARRAY[$1::text], $2::jsonb) WHERE key = 'expiry.radar'`, [key, JSON.stringify(value)]);
};
const run = async (): Promise<number> => (await db.query('SELECT contract_and_end_reminders() AS n')).rows[0].n as number;

describe('contract_and_end_reminders', () => {
  it('is off by default and writes nothing', async () => {
    const v = (await db.query(`SELECT value FROM settings WHERE key = 'expiry.radar'`)).rows[0].value as Record<string, { enabled?: boolean }>;
    expect(v.contract_payments?.enabled).toBe(false);
    expect(v.delegation_ends?.enabled).toBe(false);
    const n = await run();
    expect(n).toBe(0);
  });
  it('is safe to repeat', async () => {
    await run();
    const again = await run();
    expect(again).toBe(0);
  });

  it('contract payments: when enabled, the creator of the source record is noticed once per lead step', async () => {
    const creator = await makeUser(db, { status: 'active' });
    const outsider = await makeUser(db, { status: 'active' });
    // the creator is in scope of the Contractors module (all regions, all modules)
    const role = (await db.query('SELECT id FROM roles LIMIT 1')).rows[0].id as string;
    await db.query(
      `INSERT INTO user_role_assignments (user_id, role_id, permission_level, all_regions, all_modules) VALUES ($1, $2, 'approve'::"PermissionLevel", true, true)`,
      [creator.id, role],
    );
    const party = (await db.query(`INSERT INTO external_parties (name, type) VALUES ($1, 'cw_contractor'::"ExternalPartyType") RETURNING id`, [`Payment Co ${creator.id.slice(0, 8)}`])).rows[0].id as string;
    const record = (await db.query(
      // the Contractors register is not site-scoped: its records are global (no site, no region)
      `INSERT INTO register_records (entity_id, version_no, register_key, record_type, is_global, state, is_current, data, approved_at, current_level, created_by)
       VALUES (gen_random_uuid(), 1, 'contractors', 'contract', true, 'approved', true, '{}'::jsonb, now(), 3, $1) RETURNING id`,
      [creator.id],
    )).rows[0].id as string;
    const contract = (await db.query(
      `INSERT INTO external_party_contracts (id, party_id, contract_ref, status, origin, source_record_id, payment_every_months, next_payment_date, payment_note)
       VALUES (gen_random_uuid(), $1, 'PAY-4731', 'active', 'contract', $2, 6, cal_today() + 10, 'Second installment') RETURNING id`,
      [party, record],
    )).rows[0].id as string;
    await setKey('contract_payments', { enabled: true, lead_days: [7, 14] });
    await setKey('delegation_ends', { enabled: false, lead_days: [7, 14], roles: true, delegations: true, groups: true });

    const n = await run();
    expect(n).toBeGreaterThanOrEqual(1);
    const mine = await notices(creator.id);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ channel: 'in_app', link: `/registers/contractors/records/${record}` });
    expect(mine[0]!.title).toContain('Payment due in 14 days or less: contract PAY-4731');
    expect(mine[0]!.body).toMatch(/^10 day\(s\) left to the payment date /);
    expect(mine[0]!.body).toContain('Second installment');
    expect(await notices(outsider.id)).toEqual([]);
    const sent = await db.query(`SELECT detail FROM contractor_alerts_sent WHERE kind = 'contract_payment' AND ref_id = $1`, [contract]);
    expect(sent.rowCount).toBe(1);

    // dedupe: the same lead step is not noticed twice
    await run();
    expect(await notices(creator.id)).toHaveLength(1);

    // the payment moves inside the 7-day step: a new notice for the new step
    await db.query(`UPDATE external_party_contracts SET next_payment_date = cal_today() + 5 WHERE id = $1`, [contract]);
    await run();
    const after = await notices(creator.id);
    expect(after).toHaveLength(2);
    expect(after.some((x) => x.title.includes('Payment due in 7 days or less'))).toBe(true);
  });

  it('end reminders: when enabled, the person whose group membership ends is noticed once per lead step', async () => {
    const person = await makeUser(db, { status: 'active' });
    const outsider = await makeUser(db, { status: 'active' });
    const group = (await db.query(`INSERT INTO groups (name) VALUES ($1) RETURNING id`, [`ends-${person.id.slice(0, 8)}`])).rows[0].id as string;
    await db.query(`INSERT INTO group_members (group_id, user_id, ends_on) VALUES ($1, $2, cal_today() + 10)`, [group, person.id]);
    await setKey('contract_payments', { enabled: false, lead_days: [7, 14] });
    // only group memberships watched, so no other ending assignment of the shared database is noticed by this test
    await setKey('delegation_ends', { enabled: true, lead_days: [7, 14], roles: false, delegations: false, groups: true });

    const n = await run();
    expect(n).toBeGreaterThanOrEqual(1);
    const mine = await notices(person.id);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ channel: 'in_app', link: `/admin/users/${person.id}` });
    expect(mine[0]!.title).toContain('A group membership ends in 14 days or less');
    expect(mine[0]!.body).toMatch(/^10 day\(s\) left\. A group membership ends on /);
    expect(await notices(outsider.id)).toEqual([]);

    // dedupe: the same lead step is not noticed twice, and the member is not removed
    await run();
    expect(await notices(person.id)).toHaveLength(1);
    const member = await db.query('SELECT ends_on FROM group_members WHERE group_id = $1 AND user_id = $2', [group, person.id]);
    expect(member.rowCount).toBe(1);

    // switched off again: nothing more is written
    await setKey('delegation_ends', { enabled: false, lead_days: [7, 14], roles: false, delegations: false, groups: true });
    await db.query(`UPDATE group_members SET ends_on = cal_today() + 3 WHERE group_id = $1 AND user_id = $2`, [group, person.id]);
    expect(await run()).toBe(0);
    expect(await notices(person.id)).toHaveLength(1);
  });
});
