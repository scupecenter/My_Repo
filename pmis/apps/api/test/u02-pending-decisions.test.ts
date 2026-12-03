import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, makeUser, superDb } from './helpers';

/** Migration 4385 (U-02 step 1): pending_decisions reads each request table through that table's own door, so an administrator sees the open rows and a plain user sees none. */
let db: PgClient;
let adminId: string;
let userId: string;
let otherId: string;

beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
  userId = (await makeUser(db)).id;
  otherId = (await makeUser(db)).id;
});
afterAll(async () => { await db.end(); });

const seed = async (): Promise<void> => {
  await db.query(`INSERT INTO email_change_requests (user_id, old_email, new_email) VALUES ($1, 'old.u02@example.com', 'new.u02@example.com')`, [userId]);
  await db.query(`INSERT INTO access_requests (user_id, area, module_key, note) VALUES ($1, 'u02 area', 'sites', 'please')`, [otherId]);
  await db.query(`INSERT INTO access_requests (user_id, area, module_key, note, status, decided_at, decision_reason) VALUES ($1, 'u02 decided', 'sites', 'old', 'declined', now(), 'no')`, [otherId]);
};

describe('pending_decisions (4385)', () => {
  it('an administrator sees the open email change and access request, not the decided one', async () => {
    await db.query('BEGIN');
    await seed();
    await beginAs(db, adminId);
    const rows = (await db.query(`SELECT kind, title, door FROM pending_decisions(NULL, 200) WHERE title IN ('new.u02@example.com', 'u02 area / sites', 'u02 decided / sites')`)).rows as { kind: string; title: string; door: string }[];
    expect(rows.map((r) => r.kind).sort()).toEqual(['access_request', 'email_change']);
    expect(rows.find((r) => r.kind === 'email_change')!.door).toBe('/admin/users');
    expect(rows.find((r) => r.kind === 'access_request')!.door).toBe('/admin/profiles');
    await db.query('ROLLBACK');
  });

  it('a plain user gets none of the admin kinds, and the kind filter narrows', async () => {
    await db.query('BEGIN');
    await seed();
    await beginAs(db, userId);
    expect((await db.query(`SELECT 1 FROM pending_decisions(ARRAY['email_change', 'access_request'], 200)`)).rows).toHaveLength(0);
    await beginAs(db, adminId);
    const only = (await db.query(`SELECT DISTINCT kind FROM pending_decisions(ARRAY['access_request'], 200)`)).rows as { kind: string }[];
    expect(only.every((r) => r.kind === 'access_request')).toBe(true);
    await db.query('ROLLBACK');
  });

  it('the limit caps each kind', async () => {
    await db.query('BEGIN');
    await seed();
    await db.query(`INSERT INTO access_requests (user_id, area, module_key) VALUES ($1, 'u02 area two', 'sites')`, [otherId]);
    await beginAs(db, adminId);
    expect((await db.query(`SELECT 1 FROM pending_decisions(ARRAY['access_request'], 1)`)).rows).toHaveLength(1);
    await db.query('ROLLBACK');
  });

  it('phone_change, structure_proposal, data_reset and library_form_template are listed for an administrator and not for a plain user', async () => {
    await db.query('BEGIN');
    await db.query(`INSERT INTO phone_change_requests (user_id, old_phone, new_phone) VALUES ($1, '+218910000001', '+218910000002')`, [userId]);
    const reg = (await db.query(`SELECT register_key FROM register_definitions ORDER BY register_key LIMIT 1`)).rows[0] as { register_key: string };
    await db.query(`INSERT INTO structure_proposals (register_key, status, submitted_by, reason) VALUES ($1, 'pending', $2, 'u02 structure')`, [reg.register_key, userId]);
    await db.query(`INSERT INTO data_reset_requests (database_name, requested_by, requested_session, request_reason, expires_at) VALUES (current_database(), $1, gen_random_uuid(), 'u02 reset reason', now() + interval '1 hour')`, [userId]);
    const dt = await db.query(`INSERT INTO document_types (code, name_en, updated_at) VALUES ($1, 'U02 doc', now()) RETURNING id`, [`U02${Date.now() % 100000}`]);
    await db.query(`INSERT INTO library_form_templates (code, version, name_en, doc_type_id, trigger_task_code, numbering_pattern, html, sha256, status, created_by)
                    VALUES ('U02-FORM', 1, 'U02 form', $1, 'U02T', '{YYYY}-{NNNN}', '<p>x</p>', repeat('a', 64), 'draft', $2)`, [(dt.rows[0] as { id: string }).id, userId]);
    await beginAs(db, adminId);
    const kinds = (await db.query(`SELECT DISTINCT kind FROM pending_decisions(NULL, 200) WHERE NOT unavailable`)).rows.map((r: { kind: string }) => r.kind);
    expect(kinds).toEqual(expect.arrayContaining(['phone_change', 'structure_proposal', 'data_reset', 'library_form_template']));
    await beginAs(db, userId);
    expect((await db.query(`SELECT 1 FROM pending_decisions(NULL, 200)`)).rows).toHaveLength(0);
    await db.query('ROLLBACK');
  });

  it('a site draft in approval and a link proposal never reach a person who may not decide them', async () => {
    await db.query('BEGIN');
    await beginAs(db, userId);
    expect((await db.query(`SELECT 1 FROM pending_decisions(ARRAY['site_draft', 'link_trigger'], 200)`)).rows).toHaveLength(0);
    await db.query('ROLLBACK');
  });

  it('total is the true count of the kind, not the capped list, and nothing is flagged unavailable on a healthy read', async () => {
    await db.query('BEGIN');
    for (const area of ['u02 a', 'u02 b', 'u02 c']) await db.query(`INSERT INTO access_requests (user_id, area, module_key) VALUES ($1, $2, 'sites')`, [otherId, area]);
    await beginAs(db, adminId);
    const rows = (await db.query(`SELECT total, unavailable FROM pending_decisions(ARRAY['access_request'], 1)`)).rows as { total: string; unavailable: boolean }[];
    expect(rows).toHaveLength(1);
    expect(Number(rows[0]!.total)).toBeGreaterThanOrEqual(3);
    expect(rows[0]!.unavailable).toBe(false);
    await db.query('ROLLBACK');
  });
});
