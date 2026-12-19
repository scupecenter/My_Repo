import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeUser, releaseUiFeaturesLock, superDb, uiFeaturesLock } from './helpers';
import { addAssignment, makeSite, newRole } from './wf-helpers';

/**
 * Migrations 9885/9886 (R3): due-date reminders and overdue escalation read the register records
 * (issues, risks, meetings) directly. Off by default; once per (person, record, due date, lead day);
 * the central notification policy gate still decides delivery.
 */
let db: PgClient;
let uiLock: PgClient;
const saved = new Map<string, { had: boolean; value: unknown }>();

async function setSetting(key: string, value: unknown): Promise<void> {
  await db.query(
    `INSERT INTO settings (key, value, description, updated_at) VALUES ($1, $2::jsonb, 'test', now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [key, JSON.stringify(value)]);
}
const count = async (user: string, kind: string): Promise<number> =>
  (await db.query('SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND kind = $2', [user, kind])).rows[0].n as number;
const atHour = (hour: number): string => `((SELECT cal_today())::timestamp + interval '${hour} hours') AT TIME ZONE current_setting('TimeZone')`;

beforeAll(async () => {
  // Serialise with the other suites that write the shared ui.features row (see helpers).
  uiLock = await uiFeaturesLock();
  db = await superDb();
  for (const key of ['ui.features', 'due_dates.escalation', 'notifications.policy']) {
    const r = await db.query('SELECT value FROM settings WHERE key = $1', [key]);
    saved.set(key, { had: r.rowCount === 1, value: r.rows[0]?.value });
  }
  await setSetting('notifications.policy', { version: 0, enabled: true });
}, 600_000);   // waiting for the ui.features lock can outlast the 120 s hook timeout
afterAll(async () => {
  for (const [key, s] of saved) {
    if (s.had) await db.query('UPDATE settings SET value = $2::jsonb WHERE key = $1', [key, JSON.stringify(s.value)]);
    else await db.query('DELETE FROM settings WHERE key = $1', [key]);
  }
  await db.end();
  await releaseUiFeaturesLock(uiLock);
});

describe('due date reminders (9885) and overdue escalation (9886)', () => {
  it('tells the issue, risk and meeting-action owners once, and repeats write nothing', async () => {
    const owner = await makeUser(db, { status: 'active' });
    const site = await makeSite(db, 3, { prefix: 'DUE' });
    await addAssignment(db, owner.id, { roleId: await newRole(db), regions: [3], level: 'view' });
    const today = (await db.query('SELECT cal_today()::text AS d')).rows[0].d as string;
    const day = (n: number): string => new Date(Date.parse(today) + n * 86400000).toISOString().slice(0, 10);
    const rec = async (key: string, data: Record<string, unknown>, extra = ''): Promise<void> => {
      await db.query(
        `INSERT INTO register_records (entity_id, version_no, register_key, site_id, region_id, is_global, state, is_current, data, approved_at)
         VALUES (gen_random_uuid(), 1, $1, $2, $3, $4, 'approved', true, $5::jsonb, now()) ${extra}`,
        [key, key === 'risks' ? null : site.id, key === 'risks' ? null : 3, key === 'risks', JSON.stringify(data)]);
    };
    await rec('issues', { pending_issue: 'Due issue', owner_user: owner.id, raised_date: day(-1), due_date: day(3), issue_status: 'Open' });
    await rec('risks', { risk_statement: 'Due risk', risk_owner_user: owner.id, probability: 2, impact: 3, next_review_date: day(3), target_date: day(30), status: 'Open' });
    await rec('meetings', { action_items_list: [{ description: 'Due action', owner: owner.id, due_date: day(3), status: 'Open' }] });
    await rec('issues', { pending_issue: 'Closed issue', owner_user: owner.id, raised_date: day(-1), due_date: day(3), issue_status: 'Closed' });

    // off by default: nothing, even in the morning
    await setSetting('ui.features', { sections: { due_dates: { enabled: false, lead_days: [3], snag: true, issue: true, risk: true, meeting_action: true, document: true } } });
    expect((await db.query(`SELECT due_date_alerts(${atHour(8)}) AS n`)).rows[0].n).toBe(0);
    expect(await count(owner.id, 'due_date')).toBe(0);

    await setSetting('ui.features', { sections: { due_dates: { enabled: true, lead_days: [3], snag: true, issue: true, risk: true, meeting_action: true, document: true } } });
    // before 07:00 nothing lands
    expect((await db.query(`SELECT due_date_alerts(${atHour(6)}) AS n`)).rows[0].n).toBe(0);
    await db.query(`SELECT due_date_alerts(${atHour(8)})`);
    expect(await count(owner.id, 'due_date')).toBe(3);
    await db.query(`SELECT due_date_alerts(${atHour(9)})`);
    expect(await count(owner.id, 'due_date')).toBe(3);
  });

  it('overdue scan tells the holder at the bucket, once, and stays off until enabled', async () => {
    const owner = await makeUser(db, { status: 'active' });
    const site = await makeSite(db, 3, { prefix: 'OVD' });
    await addAssignment(db, owner.id, { roleId: await newRole(db), regions: [3], level: 'view' });
    const today = (await db.query('SELECT cal_today()::text AS d')).rows[0].d as string;
    const past = new Date(Date.parse(today) - 3 * 86400000).toISOString().slice(0, 10);
    await db.query(
      `INSERT INTO register_records (entity_id, version_no, register_key, site_id, region_id, state, is_current, data, approved_at)
       VALUES (gen_random_uuid(), 1, 'issues', $1, 3, 'approved', true, $2::jsonb, now())`,
      [site.id, JSON.stringify({ pending_issue: 'Overdue issue', owner_user: owner.id, raised_date: past, due_date: past, issue_status: 'Open' })]);
    await setSetting('due_dates.escalation', { enabled: false, overdue_days: [3], escalate_after_days: 3, quiet_start: 22, quiet_end: 7, channels: { in_app: true, email: false, push: false }, version: 0 });
    expect((await db.query(`SELECT due_date_escalation_scan(${atHour(10)}) AS n`)).rows[0].n).toBe(0);
    await setSetting('due_dates.escalation', { enabled: true, overdue_days: [3], escalate_after_days: 3, quiet_start: 22, quiet_end: 7, channels: { in_app: true, email: false, push: false }, version: 0 });
    await db.query(`SELECT due_date_escalation_scan(${atHour(10)})`);
    expect(await count(owner.id, 'due_date_overdue')).toBe(1);
    await db.query(`SELECT due_date_escalation_scan(${atHour(11)})`);
    expect(await count(owner.id, 'due_date_overdue')).toBe(1);
    // quiet hours: a fresh bucket day is not written at night (scan returns 0)
    expect((await db.query(`SELECT due_date_escalation_scan(${atHour(23)}) AS n`)).rows[0].n).toBe(0);
  });
});
