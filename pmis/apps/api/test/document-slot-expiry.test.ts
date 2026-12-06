import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeUser, superDb } from './helpers';
import { regCell } from './reg-helpers';
import { addAssignment, makeSite, newRole } from './wf-helpers';

/**
 * Migration 4117 (TRG-PROP-4): the expiry radar source `document_slots` reads document_slots.valid_to (filled at upload for a document type that
 * tracks expiry). A live register-owned slot whose date is inside a lead step notices the recipients of reminder_recipients_checked of the slot's
 * register and region, once per slot, date and step. Nothing for a slot of a type without expiry, a missing or rejected slot, a date past every
 * lead, or a switched-off entry (the seeded entry ships enabled false).
 */
const REGION = 2;
let db: PgClient;
let saved: unknown;

beforeAll(async () => {
  db = await superDb();
  saved = (await db.query(`SELECT value FROM settings WHERE key = 'expiry.radar'`)).rows[0]?.value;
});
afterAll(async () => {
  if (saved) await db.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'expiry.radar'`, [JSON.stringify(saved)]);
  await db.end();
});

const day = async (n: number): Promise<string> => (await db.query(`SELECT (cal_today() + $1::int)::text AS d`, [n])).rows[0].d as string;
const notices = async (u: string): Promise<{ title: string; body: string; link: string | null; channel: string }[]> =>
  (await db.query(`SELECT title, body, link, channel::text AS channel FROM notifications WHERE kind = 'expiry_radar' AND user_id = $1 ORDER BY created_at, title`, [u])).rows;

async function slotWith(o: { days: number; tracked?: boolean; status?: string; label?: string }): Promise<{ slotId: string; recordId: string }> {
  const site = await makeSite(db, REGION, { prefix: 'DSX' });
  const code = `DSX${Date.now() % 1000000}${Math.floor(Math.random() * 1000)}`;
  const dt = await db.query(`INSERT INTO document_types (code, name_en, has_expiry, updated_at) VALUES ($1, 'Site insurance scan', $2, now()) RETURNING id`, [code, o.tracked ?? true]);
  const rec = await db.query(
    `INSERT INTO register_records (entity_id, version_no, register_key, site_id, region_id, state, is_current, data, approved_at, current_level)
     VALUES (gen_random_uuid(), 1, 'permits_hse', $1, $2, 'approved', true, '{}'::jsonb, now(), 3) RETURNING id, entity_id`,
    [site.id, REGION],
  );
  const s = await db.query(
    `INSERT INTO document_slots (register_entity_id, register_key, site_id, region_id, doc_type_id, candidate_label, status, valid_to, updated_at)
     VALUES ($1, 'permits_hse', $2, $3, $4, $5, $6::"DocStatus", $7::date, now()) RETURNING id`,
    [rec.rows[0].entity_id, site.id, REGION, dt.rows[0].id, o.label ?? null, o.status ?? 'approved', await day(o.days)],
  );
  return { slotId: s.rows[0].id as string, recordId: rec.rows[0].id as string };
}

async function setEntry(enabled: boolean): Promise<void> {
  await db.query(
    `UPDATE settings SET value = jsonb_set(value, '{enabled}', 'true'::jsonb) WHERE key = 'expiry.radar';
     UPDATE settings SET value = jsonb_set(value, '{registers,document_slots}', $1::jsonb, true) WHERE key = 'expiry.radar'`,
    [JSON.stringify({ field: 'valid_to', lead_days: [14, 7], enabled, recipients: 'matrix', repeat_days: 0, overdue_days: 0 })],
  );
}

describe('expiry_radar_notify: the document_slots source (4117)', () => {
  it('notices the Matrix holders of the register once per lead step, and nobody else', async () => {
    const roleId = await newRole(db);
    const holder = await makeUser(db, { status: 'active' });
    const reviewer = await makeUser(db, { status: 'active' });
    const outsider = await makeUser(db, { status: 'active' });
    for (const u of [holder, reviewer]) await addAssignment(db, u.id, { roleId, regions: [REGION], modules: ['permits_hse'] });
    await regCell(db, 'permits_hse', REGION, 'entry', { user: [holder.id] });
    await regCell(db, 'permits_hse', REGION, 'review', { user: [reviewer.id] });

    const near = await slotWith({ days: 10 });                    // inside the 14-day step
    await slotWith({ days: 60 });                                 // past every lead
    await slotWith({ days: -3 });                                 // expired already (overdue 0)
    await slotWith({ days: 10, tracked: false });                 // the type tracks no expiry
    await slotWith({ days: 10, status: 'missing' });              // no current document

    // the seeded entry ships enabled false: nothing fires until it is switched on
    await setEntry(false);
    await db.query('SELECT expiry_radar_notify()');
    expect(await notices(holder.id)).toEqual([]);

    await setEntry(true);
    const n = (await db.query('SELECT expiry_radar_notify() AS n')).rows[0].n as number;
    expect(n).toBeGreaterThanOrEqual(2);
    const mine = await notices(holder.id);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ channel: 'in_app', link: `/registers/permits_hse/records/${near.recordId}` });
    expect(mine[0]!.title).toContain('Expiry in 14 days or less');
    expect(mine[0]!.title).toContain('Site insurance scan');
    expect(mine[0]!.body).toMatch(/^10 day\(s\) left/);
    expect(await notices(reviewer.id)).toHaveLength(1);
    expect(await notices(outsider.id)).toEqual([]);

    // safe to repeat: the same slot, date and step is not noticed twice
    await db.query('SELECT expiry_radar_notify()');
    expect(await notices(holder.id)).toHaveLength(1);

    // the date moves closer: the 7-day step is a new notice
    await db.query(`UPDATE document_slots SET valid_to = $2::date WHERE id = $1`, [near.slotId, await day(6)]);
    await db.query('SELECT expiry_radar_notify()');
    const after = await notices(holder.id);
    expect(after).toHaveLength(2);
    expect(after.some((x) => x.title.includes('Expiry in 7 days or less'))).toBe(true);
  });
});
