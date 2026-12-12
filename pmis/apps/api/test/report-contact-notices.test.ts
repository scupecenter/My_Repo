import { randomBytes } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, makeUser, superDb } from './helpers';

/**
 * Migration 10120 (R1-5, #852): company-contact notices on the R1-1 foundation.
 * The key is OFF by default; a send while OFF refuses; while ON, only opted-in contacts receive (require_contact_opt_in
 * is true by default), one failure never drops the rest, and every contact is logged with the company + contact +
 * address as they were at send time. The stakeholder / plan ids are stored as links even before J-4 lands.
 *
 * The settings row is toggled here with a direct UPDATE: the guarded setter is R1-1's (admin_set_reports_company_contacts,
 * migration 10000), and until R1-1 lands there is no guard trigger on this key. When both are merged the toggle must go
 * through that setter instead.
 */
const PREFIX = `r15${randomBytes(3).toString('hex')}`;
let db: PgClient;
let adminId: string;
let otherId: string;
let partyId: string;
let aliceId: string;
let bobId: string;
let carolId: string;

beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
  otherId = (await makeUser(db)).id;
  const partyType = (await db.query(`SELECT unnest(enum_range(NULL::"ExternalPartyType")) AS t`)).rows[0].t as string;
  partyId = (await db.query(
    `INSERT INTO external_parties (name, type, is_active, custom) VALUES ($1, $2, true, '{}'::jsonb) RETURNING id`,
    [`${PREFIX}-co`, partyType])).rows[0].id as string;
  const mk = async (name: string, email: string | null, primary: boolean): Promise<string> =>
    (await db.query(
      `INSERT INTO company_contacts (party_id, name, email, is_primary, is_active) VALUES ($1, $2, $3, $4, true) RETURNING id`,
      [partyId, name, email, primary])).rows[0].id as string;
  aliceId = await mk(`${PREFIX}-alice`, `${PREFIX}-alice@example.test`, true);
  bobId = await mk(`${PREFIX}-bob`, `${PREFIX}-bob@example.test`, false);
  carolId = await mk(`${PREFIX}-carol`, null, false);
});

afterAll(async () => {
  await db.end();
});

const setKeyEnabled = async (on: boolean): Promise<void> => {
  await db.query(
    `UPDATE settings SET value = jsonb_set(value, '{enabled}', $1::jsonb, true), updated_at = now() WHERE key = 'reports.company_contacts'`,
    [JSON.stringify(on)]);
};

const send = (contactIds: string[], note = 'hello', stakeholderId: string | null = null, planId: string | null = null) =>
  db.query('SELECT report_contact_notice_send($1::text, NULL::uuid, $2::text, $3::uuid[], $4::uuid, $5::uuid) AS j',
    [`${PREFIX}-pack`, note, contactIds, stakeholderId, planId]);

const begin = async (): Promise<void> => {
  await db.query('BEGIN');
  await beginAs(db, adminId);
};

describe('company-contact notices (10120)', () => {
  it('refuses while the key is off', async () => {
    await begin();
    try {
      await expect(send([aliceId])).rejects.toThrow(/action_forbidden/);
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('sends only to opted-in contacts and logs one row per contact', async () => {
    await begin();
    try {
      await setKeyEnabled(true);
      await expect(send([aliceId, bobId])).rejects.toThrow(/No eligible contact/);
      await db.query('SELECT report_contact_notice_opt_in($1::uuid, true, $2)', [aliceId, 'test opt-in']);
      const r = await send([aliceId, bobId]);
      const j = r.rows[0].j as { delivery_id: string; sent: number; failed: number; skipped: number };
      expect(j.sent).toBe(1);
      expect(j.skipped).toBe(1);
      expect(j.failed).toBe(0);
      const rows = await db.query(
        `SELECT contact_name, status FROM report_delivery_contacts WHERE delivery_id = $1 ORDER BY contact_name`,
        [j.delivery_id]);
      // Bob was skipped (not opted in), so only Alice has a log row; the skipped id is in the audit, not in the log table.
      expect(rows.rows).toHaveLength(1);
      expect(rows.rows[0].contact_name).toBe(`${PREFIX}-alice`);
      expect(rows.rows[0].status).toBe('sent');
      const delivery = await db.query(`SELECT status, run_kind FROM report_deliveries WHERE id = $1`, [j.delivery_id]);
      expect(delivery.rows[0]).toMatchObject({ status: 'sent', run_kind: 'contact_notice' });
      const mail = await db.query(
        `SELECT to_address, status FROM mail_outbox WHERE kind = 'report_contact_notice' AND to_address = $1`,
        [`${PREFIX}-alice@example.test`]);
      expect(mail.rows).toHaveLength(1);
      expect(mail.rows[0].status).toBe('queued');
      const audit = await db.query(
        `SELECT action FROM audit_log WHERE entity_id = $1 AND action = 'report_contact_notice_send'`, [j.delivery_id]);
      expect(audit.rows).toHaveLength(1);
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('stores the stakeholder and plan links even before J-4 lands', async () => {
    await begin();
    try {
      await setKeyEnabled(true);
      await db.query('SELECT report_contact_notice_opt_in($1::uuid, true, $2)', [bobId, 'test opt-in']);
      const stakeholder = '77777777-7777-7777-7777-777777777777';
      const plan = '88888888-8888-8888-8888-888888888888';
      const r = await send([bobId], 'linked', stakeholder, plan);
      const j = r.rows[0].j as { delivery_id: string; sent: number };
      expect(j.sent).toBe(1);
      const rows = await db.query(
        `SELECT stakeholder_id, communication_plan_id FROM report_delivery_contacts WHERE delivery_id = $1`,
        [j.delivery_id]);
      expect(rows.rows[0].stakeholder_id).toBe(stakeholder);
      expect(rows.rows[0].communication_plan_id).toBe(plan);
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('rejects more than the configured maximum per send', async () => {
    await begin();
    try {
      await setKeyEnabled(true);
      const ids = Array.from({ length: 21 }, () => `99999999-9999-9999-9999-${randomBytes(6).toString('hex')}`);
      await expect(send(ids)).rejects.toThrow(/At most 20 contacts/);
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('marks one suppressed contact failed, sends nothing else, and notifies the sender', async () => {
    await begin();
    try {
      await setKeyEnabled(true);
      await db.query('SELECT report_contact_notice_opt_in($1::uuid, true, $2)', [aliceId, 'test opt-in']);
      // fill the hourly cap for Alice's address (30 queued mails): her notice is suppressed, not lost silently.
      await db.query(
        `INSERT INTO mail_outbox (kind, to_address, subject, body_text, status, dedup_key, created_by)
         SELECT 'report_contact_notice', $1, 'cap', 'cap', 'queued', 'cap-' || g, $2 FROM generate_series(1, 30) g`,
        [`${PREFIX}-alice@example.test`, adminId]);
      const r = await send([aliceId], 'capped');
      const j = r.rows[0].j as { delivery_id: string; sent: number; failed: number };
      expect(j.sent).toBe(0);
      expect(j.failed).toBe(1);
      const delivery = await db.query(`SELECT status FROM report_deliveries WHERE id = $1`, [j.delivery_id]);
      expect(delivery.rows[0].status).toBe('failed');
      const row = await db.query(
        `SELECT status, error FROM report_delivery_contacts WHERE delivery_id = $1`, [j.delivery_id]);
      expect(row.rows[0].status).toBe('failed');
      expect(row.rows[0].error as string).toMatch(/suppressed/);
      const note = await db.query(
        `SELECT kind FROM notifications WHERE user_id = $1 AND kind = 'report_contact_notice_failed'`, [adminId]);
      expect(note.rows).toHaveLength(1);
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('records the opt-in choice with an audit row, and the picker list shows eligibility', async () => {
    await begin();
    try {
      await db.query('SELECT report_contact_notice_opt_in($1::uuid, true, $2)', [aliceId, 'test opt-in']);
      const audit = await db.query(
        `SELECT action FROM audit_log WHERE entity_id = $1 AND action = 'report_contact_notice_opt_in'`, [aliceId]);
      expect(audit.rows).toHaveLength(1);
      const list = await db.query('SELECT report_company_contacts_json($1::uuid) AS j', [partyId]);
      const items = list.rows[0].j as { id: string; eligible: boolean; opt_in: boolean }[];
      expect(items.find((x) => x.id === aliceId)).toMatchObject({ eligible: true, opt_in: true });
      expect(items.find((x) => x.id === carolId)).toMatchObject({ eligible: false });
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('shows the per-contact log to the owner only', async () => {
    await begin();
    try {
      await setKeyEnabled(true);
      await db.query('SELECT report_contact_notice_opt_in($1::uuid, true, $2)', [aliceId, 'test opt-in']);
      const r = await send([aliceId]);
      const deliveryId = (r.rows[0].j as { delivery_id: string }).delivery_id;
      const mine = await db.query('SELECT report_contact_notices_json($1::uuid) AS j', [deliveryId]);
      expect((mine.rows[0].j as unknown[])).toHaveLength(1);
      await beginAs(db, otherId);
      await expect(db.query('SELECT report_contact_notices_json($1::uuid) AS j', [deliveryId]))
        .rejects.toThrow(/not_found/);
    } finally {
      await db.query('ROLLBACK');
    }
  });
});
