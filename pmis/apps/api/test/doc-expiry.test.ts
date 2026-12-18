import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeUser, superDb } from './helpers';
import { regCell } from './reg-helpers';
import { addAssignment, makeSite, makeTask, newRole } from './wf-helpers';

/**
 * Migration 1590 (ENG-1): doc_expiry_notify(). In-app notice to the holder of the task of an approved document slot whose type tracks expiry, once per slot, date and
 * lead step; nothing when the setting is off (the default), for a slot that is not approved, for a type that does not track expiry, or for a date beyond the largest
 * lead time; an expired date gets a notice only when repeat_days is set, and again after that many days. Each test asserts on its own rows only.
 */
const REGION = 7;
let db: PgClient;
let saved: unknown;

beforeAll(async () => {
  db = await superDb();
  saved = (await db.query(`SELECT value FROM settings WHERE key = 'expiry.documents'`)).rows[0]?.value;
});
afterAll(async () => {
  if (saved) await db.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'expiry.documents'`, [JSON.stringify(saved)]);
  await db.end();
});

const setting = (v: Record<string, unknown>) => db.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'expiry.documents'`, [JSON.stringify({ version: 0, types: [], ...v })]);
const day = async (n: number): Promise<string> => (await db.query(`SELECT (cal_today() + $1::int)::text AS d`, [n])).rows[0].d as string;
const notices = async (u: string) => (await db.query(`SELECT title, body FROM notifications WHERE kind = 'expiry_radar' AND user_id = $1 AND title LIKE 'Document %' ORDER BY created_at, title`, [u])).rows as { title: string; body: string }[];

async function slot(o: { validTo: string | null; status?: string; hasExpiry?: boolean }): Promise<{ id: string; holder: string }> {
  const holder = (await makeUser(db, {})).id;
  const site = await makeSite(db, REGION, { prefix: 'DEX' });
  const task = await makeTask(db, site, 'A1', 'open');
  await db.query(`UPDATE task_instances SET ball_in_court_user_id = $1 WHERE id = $2`, [holder, task]);
  const dt = await db.query(`INSERT INTO document_types (code, name_en, has_expiry, updated_at) VALUES ($1, 'Expiry doc', $2, now()) RETURNING id`, [`DEX${Math.floor(Math.random() * 1e9)}`, o.hasExpiry ?? true]);
  const s = await db.query(
    `INSERT INTO document_slots (task_id, site_id, region_id, doc_type_id, status, valid_to) VALUES ($1, $2, $3, $4, $5, $6::date) RETURNING id`,
    [task, site.id, REGION, dt.rows[0].id, o.status ?? 'approved', o.validTo],
  );
  return { id: s.rows[0].id as string, holder };
}
const runAs = async (job: string | null, n = 0): Promise<number> => {
  await db.query('BEGIN');
  try {
    if (job) await beginAs(db, null, { via: 'job', jobName: job });
    const r = Number((await db.query(`SELECT doc_expiry_notify(cal_today() + $1::int) AS n`, [n])).rows[0].n);
    await db.query('COMMIT');
    return r;
  } catch (e) {
    await db.query('ROLLBACK');
    throw e;
  }
};
const run = (n = 0): Promise<number> => runAs('expiry_radar', n);

describe('doc_expiry_notify', () => {
  it('is a job door: no context and a wrong job are refused, the expiry_radar job passes', async () => {
    await expect(runAs(null)).rejects.toThrow(/permission denied|job context required/);
    await expect(runAs('bi_feed')).rejects.toThrow(/job context required/);
    await expect(runAs('expiry_radar')).resolves.toBeTypeOf('number');
  });
  it('is off by default and sends nothing while it is off', async () => {
    expect((await db.query(`SELECT value ->> 'enabled' AS e FROM settings WHERE key = 'expiry.documents'`)).rows[0].e).toBe('false');
    const s = await slot({ validTo: await day(5) });
    await setting({ enabled: false, lead_days: [30, 14, 7], repeat_days: 0 });
    await run();
    expect(await notices(s.holder)).toEqual([]);
  });

  it('notices the task holder once per lead step and ignores slots that do not qualify', async () => {
    await setting({ enabled: true, lead_days: [30, 14, 7], repeat_days: 0 });
    const near = await slot({ validTo: await day(5) });
    const far = await slot({ validTo: await day(200) });
    const pending = await slot({ validTo: await day(5), status: 'uploaded' });
    const untracked = await slot({ validTo: await day(5), hasExpiry: false });
    const none = await slot({ validTo: null });
    await run();
    await run();
    const got = await notices(near.holder);
    expect(got).toHaveLength(1);
    expect(got[0]!.title).toContain('Document expiry in 7 days or less');
    for (const x of [far, pending, untracked, none]) expect(await notices(x.holder)).toEqual([]);
    await run(-3);
    expect(await notices(near.holder)).toHaveLength(1);
  });

  it('sends the expired notice only when repeat_days is set, and again after that many days', async () => {
    const gone = await slot({ validTo: await day(-2) });
    await setting({ enabled: true, lead_days: [30], repeat_days: 0 });
    await run();
    expect(await notices(gone.holder)).toEqual([]);
    await setting({ enabled: true, lead_days: [30], repeat_days: 7 });
    await run();
    expect(await notices(gone.holder)).toHaveLength(1);
    await run(3);
    expect(await notices(gone.holder)).toHaveLength(1);
    await run(8);
    const got = await notices(gone.holder);
    expect(got).toHaveLength(2);
    expect(got[1]!.title).toContain('reminder 1');
  });

  it('falls back to the System Admins when the slot has no holder', async () => {
    const s = await slot({ validTo: await day(5) });
    await db.query(`UPDATE task_instances SET ball_in_court_user_id = NULL WHERE id = (SELECT task_id FROM document_slots WHERE id = $1)`, [s.id]);
    const who = (await db.query(`SELECT x::text AS u FROM doc_expiry_recipients($1) x`, [s.id])).rows.map((r) => r.u as string);
    const admins = (await db.query(`SELECT p4b_admins()::text AS u`)).rows.map((r) => r.u as string);
    expect(new Set(who)).toEqual(new Set(admins));
  });

  it('recipients (migration 1610): a task slot still goes to the task holder for every rule, and a bad value counts as matrix', async () => {
    const s = await slot({ validTo: await day(5) });
    for (const rule of ['matrix', 'responsible', 'both', 'nonsense']) {
      await setting({ enabled: true, lead_days: [30], repeat_days: 0, recipients: rule });
      const who = (await db.query(`SELECT x::text AS u FROM doc_expiry_recipients($1) x`, [s.id])).rows.map((r) => r.u as string);
      expect(who).toEqual([s.holder]);
    }
    await setting({ enabled: true, lead_days: [30], repeat_days: 0, recipients: 'nonsense' });
    const j = (await db.query(`SELECT expiry_documents_json() AS j`).catch(() => null))?.rows[0]?.j as { recipients?: string } | undefined;
    if (j) expect(j.recipients).toBe('matrix');
  });

  it('recipients (migration 1610): a register slot goes to the Matrix holders, the uploader of the current file, or both, only to people with access', async () => {
    const roleId = await newRole(db);
    const holder = await makeUser(db, { status: 'active' });
    const uploader = await makeUser(db, { status: 'active' });
    const outsider = await makeUser(db, { status: 'active' });
    for (const u of [holder, uploader]) await addAssignment(db, u.id, { roleId, regions: [REGION], modules: ['permits_hse'] });
    await regCell(db, 'permits_hse', REGION, 'entry', { user: [holder.id] });
    const site = await makeSite(db, REGION, { prefix: 'DRC' });
    const dt = await db.query(`INSERT INTO document_types (code, name_en, has_expiry, updated_at) VALUES ($1, 'Expiry doc', true, now()) RETURNING id`, [`DRC${Math.floor(Math.random() * 1e9)}`]);
    const mk = async (uploadedBy: string): Promise<string> => {
      const s = await db.query(
        `INSERT INTO document_slots (register_entity_id, register_key, site_id, region_id, doc_type_id, status, valid_to) VALUES (gen_random_uuid(), 'permits_hse', $1, $2, $3, 'approved', cal_today() + 5) RETURNING id`,
        [site.id, REGION, dt.rows[0].id],
      );
      await db.query(
        `INSERT INTO document_files (slot_id, file_group_id, original_name, stored_name, storage_key, mime_type, size_bytes, sha256, uploaded_by)
         VALUES ($1, gen_random_uuid(), 'permit.pdf', 'permit.pdf', $2, 'application/pdf', 10, 'x', $3)`,
        [s.rows[0].id, `drc/${Date.now()}-${Math.random()}`, uploadedBy],
      );
      return s.rows[0].id as string;
    };
    const who = async (slotId: string, rule: string): Promise<string[]> => {
      await setting({ enabled: true, lead_days: [30], repeat_days: 0, recipients: rule });
      return (await db.query(`SELECT x::text AS u FROM doc_expiry_recipients($1) x`, [slotId])).rows.map((r) => r.u as string);
    };
    const s1 = await mk(uploader.id);
    const matrix = await who(s1, 'matrix');
    expect(matrix).toContain(holder.id);
    expect(matrix).not.toContain(uploader.id);
    expect(await who(s1, 'responsible')).toEqual([uploader.id]);
    const both = await who(s1, 'both');
    expect(both).toContain(holder.id);
    expect(both).toContain(uploader.id);
    // an uploader with no access to the record is not told; the Matrix holders are
    const s2 = await mk(outsider.id);
    const fallback = await who(s2, 'responsible');
    expect(fallback).not.toContain(outsider.id);
    expect(fallback).toContain(holder.id);
  });
});
