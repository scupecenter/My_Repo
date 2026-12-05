import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeUser, superDb } from './helpers';
import { makeSite } from './wf-helpers';

/**
 * Migration 4118 (TRG-PROP-6): contract_end, lease_end and absence join the personal calendar feed (0600), each OFF by default and switched on in
 * Settings > Interface. Own rows only: registers rows the person created, and the person's own absences.
 */
const REGION = 8;
let db: PgClient;
let saved: unknown;

beforeAll(async () => {
  db = await superDb();
  saved = (await db.query(`SELECT value FROM settings WHERE key = 'ui.features'`)).rows[0]?.value;
});
afterAll(async () => {
  if (saved) await db.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'ui.features'`, [JSON.stringify(saved)]);
  await db.end();
});

const HASH = 'f'.repeat(64);

async function kindsOn(on: boolean): Promise<void> {
  await db.query(
    `UPDATE settings SET value = jsonb_set(jsonb_set(jsonb_set(value, '{sections,calendar_feed,contract_end}', $1::jsonb, true), '{sections,calendar_feed,lease_end}', $1::jsonb, true), '{sections,calendar_feed,absence}', $1::jsonb, true) WHERE key = 'ui.features'`,
    [JSON.stringify(on)],
  );
}

async function events(hash: string): Promise<{ uid: string; kind: string; date: string; title: string }[]> {
  const r = await db.query(`SELECT calendar_feed_events($1) AS ev`, [hash]);
  return (r.rows[0]?.ev ?? []) as { uid: string; kind: string; date: string; title: string }[];
}

describe('calendar_feed_events: contract_end, lease_end and absence (4118)', () => {
  it('adds the three kinds for the person only, and only when switched on', async () => {
    const user = await makeUser(db, { status: 'active' });
    const other = await makeUser(db, { status: 'active' });
    await db.query(`INSERT INTO calendar_feed_tokens (user_id, token_hash) VALUES ($1, $2) ON CONFLICT (user_id) DO UPDATE SET token_hash = $2`, [user.id, HASH]);
    const site = await makeSite(db, REGION, { prefix: 'CFK' });
    const mk = (key: string, data: Record<string, unknown>, by: string) =>
      db.query(
        `INSERT INTO register_records (entity_id, version_no, register_key, site_id, region_id, state, is_current, data, created_by, approved_at, current_level)
         VALUES (gen_random_uuid(), 1, $1, $2, $3, 'approved', true, $4::jsonb, $5, now(), 3)`,
        [key, site.id, REGION, JSON.stringify(data), by],
      );
    await mk('contractors', { contract_end: '2027-01-10', contractor_name: 'CFK Contractor' }, user.id);
    await mk('contractors', { contract_end: '2027-01-11', contractor_name: 'CFK Other' }, other.id);
    await mk('acquisition', { lease_expiry_date: '2027-02-15', contract_no: 'L-9' }, user.id);
    await db.query(`INSERT INTO absences (user_id, from_date, to_date, kind, recorded_by, created_at) VALUES ($1, '2027-03-01', '2027-03-05', 'annual', $1, now())`, [user.id]);

    // all off: nothing of the new kinds
    await kindsOn(false);
    let ev = await events(HASH);
    expect(ev.filter((e) => ['contract_end', 'lease_end', 'absence'].includes(e.kind))).toEqual([]);

    // on: the person's own rows only
    await kindsOn(true);
    ev = await events(HASH);
    const got = ev.filter((e) => ['contract_end', 'lease_end', 'absence'].includes(e.kind));
    expect(got.map((e) => e.kind).sort()).toEqual(['absence', 'contract_end', 'lease_end']);
    expect(got.find((e) => e.kind === 'contract_end')).toMatchObject({ date: '2027-01-10', title: 'Contract ends' });
    expect(got.find((e) => e.kind === 'lease_end')).toMatchObject({ date: '2027-02-15' });
    expect(got.find((e) => e.kind === 'absence')).toMatchObject({ date: '2027-03-01', title: 'Absence starts' });
    // the other person's contractor never appears
    expect(ev.some((e) => e.kind === 'contract_end' && e.date === '2027-01-11')).toBe(false);

    await db.query(`DELETE FROM calendar_feed_tokens WHERE user_id = $1`, [user.id]);
  });
});
