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

describe('pending_decisions_work (4530)', () => {
  it('a plain user without the Approvals right gets no rows, and an administrator reads without error, only the two kinds', async () => {
    await db.query('BEGIN');
    await beginAs(db, userId);
    expect((await db.query(`SELECT 1 FROM pending_decisions_work(NULL, 200)`)).rows).toHaveLength(0);
    await beginAs(db, adminId);
    const kinds = (await db.query(`SELECT DISTINCT kind FROM pending_decisions_work(NULL, 200)`)).rows as { kind: string }[];
    expect(kinds.every((r) => ['task_approval', 'register_approval'].includes(r.kind))).toBe(true);
    expect((await db.query(`SELECT 1 FROM pending_decisions_work(ARRAY['email_change'], 200)`)).rows).toHaveLength(0);
    await db.query('ROLLBACK');
  });

  it('every row is a task or record that waits at review or approval, with its own door', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const rows = (await db.query(`SELECT kind, ref, door FROM pending_decisions_work(NULL, 200)`)).rows as { kind: string; ref: string; door: string }[];
    for (const r of rows) {
      if (r.kind === 'task_approval') expect(r.door).toBe('/approvals');
      else expect(r.door).toBe(`/registers/${r.door.split('/')[2]}/records/${r.ref}`);
    }
    await db.query('ROLLBACK');
  });
});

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
});
