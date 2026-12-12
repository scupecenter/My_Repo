import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeUser, superDb } from './helpers';

/** Migration 9508: idm_audit writes is_admin_override only for a signed-in System Admin actor. */
let db: Pg;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

const flag = async (actor: string | null, id: string): Promise<boolean> => {
  await db.query('BEGIN');
  try {
    await beginAs(db, actor);
    await db.query(`SELECT idm_audit('idm_override_probe', 'idm_probe', $1, NULL, NULL, 'test')`, [id]);
    await db.query('COMMIT');
  } catch (e) {
    await db.query('ROLLBACK');
    throw e;
  }
  const r = await db.query(`SELECT is_admin_override AS f, actor_id FROM audit_log WHERE entity_type = 'idm_probe' AND entity_id = $1`, [id]);
  expect(r.rows).toHaveLength(1);
  expect(r.rows[0].actor_id).toBe(actor);
  return r.rows[0].f as boolean;
};

describe('idm_audit is_admin_override (9508)', () => {
  it('false for an anonymous caller (the public share link)', async () => {
    expect(await flag(null, `anon-${Date.now()}`)).toBe(false);
  });

  it('false for a signed-in person who is not a System Admin', async () => {
    const u = await makeUser(db, { assigned: false });
    await db.query("UPDATE users SET status = 'active' WHERE id = $1", [u.id]);
    expect(await flag(u.id, `plain-${Date.now()}`)).toBe(false);
  });

  it('true for a System Admin', async () => {
    const a = await db.query(
      `SELECT gm.user_id FROM group_members gm JOIN groups g ON g.id = gm.group_id AND g.is_system_admins AND g.is_active
         JOIN users u ON u.id = gm.user_id AND u.status = 'active' LIMIT 1`,
    );
    expect(a.rows.length).toBeGreaterThan(0);
    expect(await flag(a.rows[0].user_id as string, `admin-${Date.now()}`)).toBe(true);
  });
});
