import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeUser, notificationSettingsLock, releaseNotificationSettingsLock, superDb } from './helpers';
import { regCell } from './reg-helpers';
import { addAssignment, makeSite, newRole } from './wf-helpers';

/**
 * Migration 0360 (A3): expiry_radar_notify(). In-app notice to the Matrix holders of a register when a date that ends something is within a lead time of the
 * setting expiry.radar. One notice per record, date and lead step; nothing for a record that is not current and approved, for an expired date, or for a person
 * who is not in the register's Matrix row; nothing at all when the setting is off. It changes no record.
 */
const REGION = 7;
let db: PgClient;
let settingsLock: PgClient;
let saved: unknown;

beforeAll(async () => {
  // Serialise with the suites that switch the shared notification settings (see helpers): the policy
  // suite turns the notifications.policy switch off and lowers the hourly cap globally, and the gate
  // then suppresses this suite's expiry_radar inserts while both run in parallel on the one test
  // database (CI 2026-12-15: car_dispatcher.insurance_expiry saw 0 notices). Holding the same lock
  // for the whole file keeps those windows out; the setting restored below is released after.
  settingsLock = await notificationSettingsLock();
  db = await superDb();
  saved = (await db.query(`SELECT value FROM settings WHERE key = 'expiry.radar'`)).rows[0]?.value;
}, 600_000);   // waiting for the notification-settings lock can outlast the 120 s hook timeout
afterAll(async () => {
  if (saved) await db.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'expiry.radar'`, [JSON.stringify(saved)]);
  await db.end();
  await releaseNotificationSettingsLock(settingsLock);
});

const day = async (n: number): Promise<string> => (await db.query(`SELECT (cal_today() + $1::int)::text AS d`, [n])).rows[0].d as string;
const today = async (): Promise<string> => day(0);

async function permit(data: Record<string, unknown>, o: { state?: string; current?: boolean } = {}): Promise<string> {
  const r = await db.query(
    `INSERT INTO register_records (entity_id, version_no, register_key, site_id, region_id, state, is_current, data, approved_at, current_level)
     VALUES (gen_random_uuid(), 1, 'permits_hse', $1, $2, $3, $4, $5::jsonb, now(), 3) RETURNING id`,
    [(await makeSite(db, REGION, { prefix: 'EXR' })).id, REGION, o.state ?? 'approved', o.current ?? true, JSON.stringify(data)],
  );
  return r.rows[0].id as string;
}
const notices = async (u: string): Promise<{ title: string; body: string; link: string; channel: string }[]> =>
  (await db.query(`SELECT title, body, link, channel::text AS channel FROM notifications WHERE kind = 'expiry_radar' AND user_id = $1 ORDER BY created_at, title`, [u])).rows;

describe('expiry_radar_notify', () => {
  it('notices the Matrix holders once per lead step, and nobody else', async () => {
    const roleId = await newRole(db);
    const holder = await makeUser(db, { status: 'active' });
    const reviewer = await makeUser(db, { status: 'active' });
    const outsider = await makeUser(db, { status: 'active' });
    for (const u of [holder, reviewer]) await addAssignment(db, u.id, { roleId, regions: [REGION], modules: ['permits_hse'] });
    await regCell(db, 'permits_hse', REGION, 'entry', { user: [holder.id] });
    await regCell(db, 'permits_hse', REGION, 'review', { user: [reviewer.id] });
    await db.query(`UPDATE settings SET value = jsonb_set(value, '{enabled}', 'true'::jsonb) WHERE key = 'expiry.radar'`);

    const in10 = await permit({ valid_to: await day(10) });          // inside the 14-day step
    await permit({ valid_to: await day(60) });                       // too far
    await permit({ valid_to: await day(-3) });                       // expired already
    await permit({ valid_to: await day(5) }, { state: 'entry', current: false }); // not approved
    await permit({ valid_to: await day(5) }, { state: 'approved', current: false }); // an older version

    const n = (await db.query('SELECT expiry_radar_notify() AS n')).rows[0].n as number;
    expect(n).toBeGreaterThanOrEqual(2);
    const mine = await notices(holder.id);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ channel: 'in_app', link: `/registers/permits_hse/records/${in10}` });
    expect(mine[0]!.title).toContain('Expiry in 14 days or less');
    expect(mine[0]!.body).toMatch(/^10 day\(s\) left/);
    expect(await notices(reviewer.id)).toHaveLength(1);
    expect(await notices(outsider.id)).toEqual([]);

    // safe to repeat: the same step is not noticed twice
    await db.query('SELECT expiry_radar_notify()');
    expect(await notices(holder.id)).toHaveLength(1);

    // the date moves closer: the 7-day step is a new notice
    await db.query(`UPDATE register_records SET data = jsonb_set(data, '{valid_to}', to_jsonb($2::text)) WHERE id = $1`, [in10, await day(6)]);
    await db.query('SELECT expiry_radar_notify()');
    const after = await notices(holder.id);
    expect(after).toHaveLength(2);
    expect(after.some((x) => x.title.includes('Expiry in 7 days or less'))).toBe(true);
  });

  it('a lead time of 0 notices a record whose date is today, and not one that expired yesterday (FT-45)', async () => {
    const roleId = await newRole(db);
    const holder = await makeUser(db, { status: 'active' });
    await addAssignment(db, holder.id, { roleId, regions: [REGION], modules: ['permits_hse'] });
    await regCell(db, 'permits_hse', REGION, 'entry', { user: [holder.id] });
    await db.query(`UPDATE settings SET value = jsonb_set(jsonb_set(value, '{enabled}', 'true'::jsonb), '{registers,permits_hse,lead_days}', '[0]'::jsonb) WHERE key = 'expiry.radar'`);
    const dueToday = await permit({ valid_to: await today() });
    await permit({ valid_to: await day(-1) });
    await db.query('SELECT expiry_radar_notify()');
    const mine = await notices(holder.id);
    expect(mine).toHaveLength(1);
    expect(mine[0]!.title).toContain('Expiry in 0 days or less');
    expect(mine[0]).toMatchObject({ link: `/registers/permits_hse/records/${dueToday}` });
    expect(mine[0]!.body).toMatch(/^0 day\(s\) left/);
  });

  it('follows the setting: another lead list, another register field, and off', async () => {
    const roleId = await newRole(db);
    const holder = await makeUser(db, { status: 'active' });
    await addAssignment(db, holder.id, { roleId, regions: [REGION], modules: ['acquisition'] });
    await regCell(db, 'acquisition', REGION, 'entry', { user: [holder.id] });
    const lease = (await db.query(
      `INSERT INTO register_records (entity_id, version_no, register_key, site_id, region_id, state, is_current, data, approved_at, current_level)
       VALUES (gen_random_uuid(), 1, 'acquisition', $1, $2, 'approved', true, $3::jsonb, now(), 3) RETURNING id`,
      [(await makeSite(db, REGION, { prefix: 'EXR' })).id, REGION, JSON.stringify({ lease_expiry_date: await day(20) })])).rows[0].id as string;
    expect(await today()).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    // 20 days left and the default steps are 30, 14, 7: the 30-day notice
    await db.query('SELECT expiry_radar_notify()');
    expect((await notices(holder.id)).map((x) => x.title)).toEqual([expect.stringContaining('Expiry in 30 days or less')]);

    // lead times are data: with only a 10-day step the 20-day record is quiet; off means off
    await db.query(`UPDATE settings SET value = jsonb_set(value, '{registers,acquisition,lead_days}', '[10]'::jsonb) WHERE key = 'expiry.radar'`);
    await db.query(`DELETE FROM notifications WHERE kind = 'expiry_radar' AND user_id = $1`, [holder.id]);
    await db.query('SELECT expiry_radar_notify()');
    expect(await notices(holder.id)).toEqual([]);
    await db.query(`UPDATE settings SET value = jsonb_set(jsonb_set(value, '{registers,acquisition,lead_days}', '[30]'::jsonb), '{enabled}', 'false'::jsonb) WHERE key = 'expiry.radar'`);
    await db.query('SELECT expiry_radar_notify()');
    expect(await notices(holder.id)).toEqual([]);
    expect((await db.query(`SELECT data ->> 'lease_expiry_date' AS d FROM register_records WHERE id = $1`, [lease])).rows[0].d).toBe(await day(20));
  });
});

/**
 * Migration 1450 (REN-1): the five added sources are off until switched on, each reads its own date field, and each notices once per lead step through the
 * same pipeline (a Matrix holder of the register receives it, the record link is the register record).
 */
describe('expiry radar added sources (1450)', () => {
  const SOURCES: { reg: string; field: string; type?: string }[] = [
    { reg: 'contractors', field: 'contract_end', type: 'contract' },
    { reg: 'car_dispatcher', field: 'insurance_expiry' },
    { reg: 'car_dispatcher', field: 'permit_expiry' },
    { reg: 'car_dispatcher', field: 'inspection_date' },
    { reg: 'acquisition', field: 'lease_termination_notice_date' },
  ];
  const entryKey = async (reg: string, field: string): Promise<string | null> =>
    ((await db.query(
      `SELECT en.key FROM settings st, jsonb_each(st.value -> 'registers') en WHERE st.key = 'expiry.radar' AND split_part(en.key, '#', 1) = $1 AND en.value ->> 'field' = $2`, [reg, field])).rows[0]?.key as string | undefined) ?? null;
  const count = async (link: string): Promise<number> => (await db.query(`SELECT count(*)::int AS n FROM notifications WHERE kind = 'expiry_radar' AND link = $1`, [link])).rows[0].n as number;

  for (const src of SOURCES) {
    it(`${src.reg}.${src.field}: seeded off, then notices once per step when switched on`, async () => {
      const key = await entryKey(src.reg, src.field);
      expect(key).not.toBeNull();
      const entry = (await db.query(`SELECT value #> ARRAY['registers', $1::text] AS e FROM settings WHERE key = 'expiry.radar'`, [key])).rows[0].e as { enabled?: boolean };
      expect(entry.enabled).toBe(false);

      const roleId = await newRole(db);
      const holder = await makeUser(db, { status: 'active' });
      await addAssignment(db, holder.id, { roleId, regions: [REGION], modules: [src.reg] });
      await regCell(db, src.reg, REGION, 'entry', { user: [holder.id] });
      const rec = (await db.query(
        `INSERT INTO register_records (entity_id, version_no, register_key, record_type, site_id, region_id, state, is_current, data, approved_at, current_level)
         VALUES (gen_random_uuid(), 1, $1, $2, $3, $4, 'approved', true, $5::jsonb, now(), 3) RETURNING id`,
        [src.reg, src.type ?? null, (await makeSite(db, REGION, { prefix: 'EXS' })).id, REGION, JSON.stringify({ [src.field]: await day(5) })])).rows[0].id as string;
      const link = `/registers/${src.reg}/records/${rec}`;

      await db.query(`UPDATE settings SET value = jsonb_set(value, '{enabled}', 'true'::jsonb) WHERE key = 'expiry.radar'`);
      await db.query('SELECT expiry_radar_notify()');
      expect(await count(link)).toBe(0); // the source is off

      await db.query(`UPDATE settings SET value = jsonb_set(value, ARRAY['registers', $1::text, 'enabled'], 'true'::jsonb) WHERE key = 'expiry.radar'`, [key]);
      await db.query('SELECT expiry_radar_notify()');
      const first = await count(link);
      expect(first).toBeGreaterThanOrEqual(1);
      await db.query('SELECT expiry_radar_notify()');
      expect(await count(link)).toBe(first); // once per step
    });
  }
});

