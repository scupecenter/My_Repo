import { randomBytes } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, grantProfile, makeAdmin, makeUser, superDb } from './helpers';

/**
 * ai-design48 foundation persisted core acceptance/integration/RLS: hierarchical
 * stored settings with rollback, server-derived scope (a forged owner/scope
 * cannot widen access), real grid permissions, notification outbox dispatch,
 * background trigger escalation, and RLS closed to the app role.
 */
const KEY = `ai48.foundation.test-${randomBytes(3).toString('hex')}`;
let db: PgClient;
let adminId: string;

beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
});
afterAll(async () => { await db.end(); });

describe('ai48 foundation persisted core', () => {
  it('resolves global -> user settings, saves with reason and rolls back', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    await db.query('SELECT ai48_settings_save($1,$2,$3,$4::jsonb,$5)', ['global', '', KEY, JSON.stringify({ enabled: true, limit: 5 }), 'seed global layer']);
    await db.query('SELECT ai48_settings_save($1,$2,$3,$4::jsonb,$5)', ['user', 'forged-user-id', KEY, JSON.stringify({ enabled: true, limit: 9 }), 'user layer wins']);
    const resolved = (await db.query('SELECT ai48_settings_resolve($1, NULL) AS j', [KEY])).rows[0].j;
    expect(resolved.found).toBe(true);
    expect(resolved.scope).toBe('user');
    expect(resolved.value.limit).toBe(9);
    expect(resolved.layers.map((l: { scope: string }) => l.scope)).toEqual(['global', 'user']);
    await db.query('SELECT ai48_settings_rollback($1,$2,$3,$4,$5)', ['user', adminId, KEY, 1, 'rollback to first user version']);
    const after = (await db.query('SELECT ai48_settings_resolve($1, NULL) AS j', [KEY])).rows[0].j;
    expect(after.value.limit).toBe(9);
    const audit = await db.query("SELECT count(*)::int AS n FROM audit_log WHERE action = 'ai48_settings_save' AND entity_id LIKE $1", [`%${KEY}`]);
    expect(audit.rows[0].n).toBeGreaterThanOrEqual(3);
    await db.query('ROLLBACK');
  });

  it('keeps records owner-scoped and rejects a user without the grid grant', async () => {
    await db.query('BEGIN');
    const owner = await makeUser(db, { status: 'active' });
    const stranger = await makeUser(db, { status: 'active' });
    await grantProfile(db, owner.id, [['ai', 'view'], ['ai', 'edit'], ['quality', 'view'], ['quality', 'edit']]);
    await beginAs(db, owner.id);
    const rec = (await db.query(
      'SELECT ai48_record_save($1,$2,NULL,$3,$4::jsonb,$5::jsonb,NULL,NULL,$6,$7,NULL) AS j',
      ['AI-04.04', 'acceptance', 'scoped record', JSON.stringify({ ok: true }), JSON.stringify([{ type: 'site', id: 's1' }]), 'open', `idem-${KEY}`],
    )).rows[0].j;
    expect(rec.owner_id).toBe(owner.id);
    const again = (await db.query(
      'SELECT ai48_record_save($1,$2,NULL,$3,$4::jsonb,$5::jsonb,NULL,NULL,$6,$7,NULL) AS j',
      ['AI-04.04', 'acceptance', 'scoped record', JSON.stringify({ ok: true }), '[]', 'open', `idem-${KEY}`],
    )).rows[0].j;
    expect(again.id).toBe(rec.id);
    await beginAs(db, stranger.id);
    await db.query('SAVEPOINT stranger_get');
    await db.query('SAVEPOINT ai48_reject');
    await expect(db.query('SELECT ai48_record_get($1) AS j', [rec.id])).rejects.toThrow(/required|not your record/);
    await db.query('ROLLBACK TO SAVEPOINT ai48_reject');
    await db.query('ROLLBACK TO SAVEPOINT stranger_get');
    await db.query('SAVEPOINT stranger_save');
    await db.query('SAVEPOINT ai48_reject');
    await expect(db.query(
      'SELECT ai48_record_save($1,$2,NULL,$3,$4::jsonb,$5::jsonb,NULL,NULL,$6,NULL,NULL) AS j',
      ['AI-04.04', 'acceptance', 'forged', '{}', '[]', 'open'],
    )).rejects.toThrow(/required/);
    await db.query('ROLLBACK TO SAVEPOINT ai48_reject');
    await db.query('ROLLBACK TO SAVEPOINT stranger_save');
    await db.query('ROLLBACK');
  });

  it('dispatches the outbox into the unified notifications and escalates overdue work', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const rec = (await db.query(
      "SELECT ai48_record_save($1,$2,NULL,$3,$4::jsonb,'[]'::jsonb,NULL,NULL,'open',NULL, now() - interval '1 hour') AS j",
      ['AI-04.04', 'acceptance-overdue', 'overdue item', '{}'],
    )).rows[0].j;
    // ai48_trigger_tick takes a try-advisory lock: under file parallelism a
    // sibling persisted test may hold it, and the tick then returns locked
    // with escalated 0. Retry (bounded) until this transaction gets the
    // lock; the assertions below are unchanged.
    let tick = (await db.query('SELECT ai48_trigger_tick() AS j')).rows[0].j;
    for (let attempt = 0; tick.locked && attempt < 100; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      tick = (await db.query('SELECT ai48_trigger_tick() AS j')).rows[0].j;
    }
    expect(tick.escalated).toBeGreaterThanOrEqual(1);
    const notes = await db.query(
      "SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND module_key = 'ai' AND title LIKE 'Overdue AI item%'",
      [adminId]);
    expect(notes.rows[0].n).toBeGreaterThanOrEqual(1);
    const events = await db.query("SELECT count(*)::int AS n FROM ai48_events WHERE record_id = $1 AND event = 'escalated'", [rec.id]);
    expect(events.rows[0].n).toBe(1);
    await db.query('ROLLBACK');
  });

  it('has RLS enabled and forced on every ai48 table', async () => {
    const rows = await db.query(
      `SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class
       WHERE relname IN ('ai48_settings','ai48_settings_history','ai48_records','ai48_events')`);
    expect(rows.rows).toHaveLength(4);
    for (const r of rows.rows) {
      expect(r.relrowsecurity).toBe(true);
      expect(r.relforcerowsecurity).toBe(true);
    }
    // 12734: ai48_outbox is a view over the one forced-RLS outbox.
    const view = await db.query(
      `SELECT (SELECT relkind FROM pg_class WHERE relname = 'ai48_outbox') AS kind,
              (SELECT relforcerowsecurity FROM pg_class WHERE relname = 'automation_event_outbox') AS forced`);
    expect(view.rows[0]).toEqual({ kind: 'v', forced: true });
  });
});
