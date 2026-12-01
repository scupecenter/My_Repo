import { randomBytes } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeUser, superDb } from './helpers';

/**
 * Item 12 (migration 1580): (1) quiet time is on while snoozed and the policy digest hour gate is closed before the hour and open after it (the gates the radar, SLA, due date and digest notices pass through; the mail-block per kind is covered in notification-personal.test.ts); the policy digest hour gate is closed before the hour and open after it;
 * (2) the contract end date stored in two places (external_parties.contract_end and the company row of external_party_contracts.end_date) cannot drift unseen.
 */
let db: PgClient;
const TAG = randomBytes(3).toString('hex');
beforeAll(async () => { db = await superDb(); });
afterAll(async () => { await db.end(); });

describe('quiet time and the digest', () => {
  it('a snoozed person is in quiet time (so the digest and radar mail wait, 0583); the policy digest hour gates the digest', async () => {
    const u = await makeUser(db, { status: 'active' });
    await db.query(`INSERT INTO notification_user_prefs (user_id, snooze_until) VALUES ($1, now() + interval '1 hour')`, [u.id]);
    expect((await db.query(`SELECT notif_user_quiet($1) AS q`, [u.id])).rows[0].q).toBe(true);
    await db.query(`UPDATE notification_user_prefs SET snooze_until = NULL WHERE user_id = $1`, [u.id]);
    expect((await db.query(`SELECT notif_user_quiet($1) AS q`, [u.id])).rows[0].q).toBe(false);
    const v = (await db.query(`SELECT notif_policy_view(notif_policy_raw()) AS v`)).rows[0].v as { timezone: string; digest_hour: number };
    const hour = v.digest_hour;
    const before = `2031-03-04T${String(Math.max(hour - 1, 0)).padStart(2, '0')}:00:00`;
    const after = `2031-03-04T${String(hour).padStart(2, '0')}:30:00`;
    const due = async (local: string) => (await db.query(`SELECT notif_digest_due(($1::timestamp AT TIME ZONE $2)) AS d`, [local, v.timezone])).rows[0].d as boolean;
    expect(await due(after)).toBe(true);
    if (hour > 0) expect(await due(before)).toBe(false);
  });
});

describe('contract end drift (1580)', () => {
  it('reports a party whose two stored contract end dates differ and nothing when they agree', async () => {
    const id = (await db.query(`SELECT gen_random_uuid() AS id`)).rows[0].id as string;
    await db.query(`INSERT INTO external_parties (id, name, type, contract_ref, contract_start, contract_end, is_active) VALUES ($1, $2, 'cw_contractor', 'C-1', '2031-01-01', '2031-12-31', true)`, [id, `Drift ${TAG}`]);
    await db.query(`INSERT INTO external_party_contracts (id, party_id, contract_ref, start_date, end_date, status, origin) VALUES ($1, $1, 'C-1', '2031-01-01', '2031-12-31', 'active', 'company')`, [id]);
    const mine = async () => (await db.query(`SELECT * FROM contract_end_drift() WHERE party_id = $1`, [id])).rows;
    expect(await mine()).toEqual([]);
    await db.query(`UPDATE external_parties SET contract_end = '2032-06-30' WHERE id = $1`, [id]);
    const rows = await mine();
    expect(rows).toHaveLength(1);
    await db.query(`UPDATE external_party_contracts SET end_date = '2032-06-30' WHERE id = $1`, [id]);
    expect(await mine()).toEqual([]);
  });
});
