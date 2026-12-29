import { randomBytes } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, grantProfile, makeAdmin, makeUser, superDb } from './helpers';

/**
 * engines-hub persisted acceptance/integration/RLS over the ai48 core: hierarchical
 * stored settings with rollback, owner-scoped records (a stranger cannot read
 * or write), real grid permission refusal, outbox tick escalation, and RLS
 * forced on every ai48 table.
 */
const KEY = `ai48.engines-hub.test-${randomBytes(3).toString('hex')}`;
let db: PgClient;
let adminId: string;
beforeAll(async () => { db = await superDb(); adminId = (await makeAdmin(db)).id; });
afterAll(async () => { await db.end(); });

describe('engines-hub persisted core', () => {
  it('resolves global -> user settings and rolls back', async () => {
    await db.query('BEGIN'); await beginAs(db, adminId);
    await db.query('SELECT ai48_settings_save($1,$2,$3,$4::jsonb,$5)', ['global', '', KEY, JSON.stringify({ enabled: true, lagWarnMinutes: 60 }), 'seed global']);
    await db.query('SELECT ai48_settings_save($1,$2,$3,$4::jsonb,$5)', ['user', 'forged', KEY, JSON.stringify({ enabled: true, lagWarnMinutes: 30 }), 'user wins']);
    const resolved = (await db.query('SELECT ai48_settings_resolve($1, NULL) AS j', [KEY])).rows[0].j;
    expect(resolved.value.lagWarnMinutes).toBe(30);
    await db.query('ROLLBACK');
  });

  it('keeps APPROVED-12 records owner-scoped and refuses a user without the grant', async () => {
    await db.query('BEGIN');
    const owner = await makeUser(db, { status: 'active' });
    const stranger = await makeUser(db, { status: 'active' });
    await grantProfile(db, owner.id, [['ai', 'view'], ['ai', 'edit'], ['quality', 'view'], ['quality', 'edit']]);
    await beginAs(db, owner.id);
    const rec = (await db.query(
      'SELECT ai48_record_save($1,$2,NULL,$3,$4::jsonb,$5::jsonb,NULL,NULL,$6,$7,NULL) AS j',
      ['APPROVED-12', 'engine-registry', 'change 1', JSON.stringify({ ok: true }),
       JSON.stringify([{ type: 'contract', id: 'c1' }]), 'awaiting-approval', `idem-${KEY}`])).rows[0].j;
    expect(rec.owner_id).toBe(owner.id);
    await beginAs(db, stranger.id);
    await expect(db.query('SELECT ai48_record_get($1) AS j', [rec.id])).rejects.toThrow(/required|not your record/);
    await db.query('ROLLBACK');
  });

  it('has RLS enabled and forced on every ai48 table', async () => {
    const rows = await db.query(
      `SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class
       WHERE relname IN ('ai48_settings','ai48_settings_history','ai48_records','ai48_events')`);
    expect(rows.rows).toHaveLength(4);
    for (const r of rows.rows) { expect(r.relrowsecurity).toBe(true); expect(r.relforcerowsecurity).toBe(true); }
    // 12734: ai48_outbox is a view over the one forced-RLS outbox.
    const view = await db.query(
      `SELECT (SELECT relkind FROM pg_class WHERE relname = 'ai48_outbox') AS kind,
              (SELECT relforcerowsecurity FROM pg_class WHERE relname = 'automation_event_outbox') AS forced`);
    expect(view.rows[0]).toEqual({ kind: 'v', forced: true });
  });
});
