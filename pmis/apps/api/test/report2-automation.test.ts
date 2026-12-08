import { randomBytes, randomUUID } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, superDb } from './helpers';

/**
 * Report2 A3/A6/A8/A10 + opportunity 1 (migration 9110): push claim setting, email/push channels OFF by
 * default, one delivery retry door, audit fallback + replay, automation health door.
 */
const PREFIX = `r2${randomBytes(3).toString('hex')}`;
let db: PgClient;
let adminId: string;
beforeAll(async () => { db = await superDb(); adminId = (await makeAdmin(db)).id; });
afterAll(async () => { await db.end(); });

describe('report2 automation reliability (9110)', () => {
  it('channels default OFF, health door reports them, setting them is audited', async () => {
    await db.query('BEGIN'); await beginAs(db, adminId);
    await db.query(`DELETE FROM settings WHERE key IN ('automation.email_channel_enabled', 'automation.push_channel_enabled')`);
    const ch = (await db.query('SELECT automation_channels_json() AS j')).rows[0].j;
    expect(ch).toMatchObject({ email: false, push: false });
    expect(ch.push_claim_seconds).toBeGreaterThanOrEqual(10);
    const health = (await db.query('SELECT automation_health_json() AS j')).rows[0].j;
    expect(health.channels).toEqual({ email: false, push: false });
    expect(health).toHaveProperty('mail');
    expect(health).toHaveProperty('audit_fallback_pending');
    const set = (await db.query(`SELECT admin_set_automation_channels(true, false, 'enable email for the test') AS j`)).rows[0].j;
    expect(set).toMatchObject({ email: true, push: false });
    const audit = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'automation_channels_update'`);
    expect(audit.rows[0].n).toBe(1);
    await expect(db.query(`SELECT admin_set_automation_channels(true, true, 'x')`)).rejects.toThrow(/reason/);
    await db.query('ROLLBACK');
  });

  it('delivery_retry requeues a dead outbound delivery with a reason and audit; unknown kinds are refused', async () => {
    await db.query('BEGIN'); await beginAs(db, adminId);
    const dest = await db.query(
      `INSERT INTO outbound_destinations (id, kind, label, target, events, secret_enc) VALUES (gen_random_uuid(), 'webhook', $1, 'https://hooks.example.test/x', ARRAY['alert_rule'], 'enc-test') RETURNING id`, [`${PREFIX}-hook`]);
    const del = await db.query(
      `INSERT INTO outbound_deliveries (destination_id, event, notification_id, payload, status, attempts) VALUES ($1, 'alert_rule', gen_random_uuid(), '{}'::jsonb, 'dead', 5) RETURNING id`, [dest.rows[0].id]);
    const id = del.rows[0].id as string;
    const out = (await db.query(`SELECT delivery_retry('outbound', $1::uuid, 'retry after fixing the endpoint') AS j`, [id])).rows[0].j;
    expect(out).toMatchObject({ kind: 'outbound', retried: true });
    const cur = await db.query('SELECT status, attempts FROM outbound_deliveries WHERE id = $1', [id]);
    expect(cur.rows[0]).toMatchObject({ status: 'queued', attempts: 0 });
    await expect(db.query(`SELECT delivery_retry('sms', $1::uuid, 'no such kind')`, [randomUUID()])).rejects.toThrow(/kind/);
    await db.query('ROLLBACK');
  });

  it('audit_write_safe fails closed, and replay of a parked row writes it once with the original actor', async () => {
    const originalActor = (await makeAdmin(db)).id;
    await db.query('BEGIN'); await beginAs(db, adminId);
    const ok = await db.query(`SELECT audit_write_safe('report2_probe', 'setting', $1, NULL, '{"a":1}'::jsonb, 'probe') AS id`, [PREFIX]);
    expect(Number(ok.rows[0].id)).toBeGreaterThan(0);
    const fb = await db.query(
      `INSERT INTO audit_fallback (action, entity_type, entity_id, after, reason, error, actor_id) VALUES ('report2_fallback', 'setting', $1, '{"b":2}'::jsonb, 'original reason', 'boom', $2::uuid) RETURNING id`, [PREFIX, originalActor]);
    const list = (await db.query('SELECT audit_fallback_json() AS j')).rows[0].j;
    expect(list.pending).toBeGreaterThanOrEqual(1);
    const replayed = (await db.query(`SELECT audit_fallback_replay($1::bigint, 'replay after the fix') AS j`, [fb.rows[0].id])).rows[0].j;
    expect(replayed).toMatchObject({ replayed: true });
    const audit = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'report2_fallback' AND entity_id = $1`, [PREFIX]);
    expect(audit.rows[0].n).toBe(1);
    const who = await db.query(`SELECT actor_id::text AS a, on_behalf_of::text AS o FROM audit_log WHERE action = 'report2_fallback' AND entity_id = $1`, [PREFIX]);
    expect(who.rows[0]).toEqual({ a: adminId, o: originalActor });
    await expect(db.query(`SELECT audit_fallback_replay($1::bigint, 'again')`, [fb.rows[0].id])).rejects.toThrow(/not pending/);
    await db.query('ROLLBACK');
  });

  it('a failed audit write fails the transaction and parks nothing in audit_fallback', async () => {
    await db.query('BEGIN'); await beginAs(db, adminId);
    const before = (await db.query('SELECT count(*)::int AS n FROM audit_fallback')).rows[0].n;
    await expect(db.query(`SELECT audit_write_safe('Bad Action!', 'setting', $1, NULL, NULL, 'probe')`, [PREFIX])).rejects.toMatchObject({ code: '23514' });
    await db.query('ROLLBACK');
    await db.query('BEGIN'); await beginAs(db, adminId);
    const after = (await db.query('SELECT count(*)::int AS n FROM audit_fallback')).rows[0].n;
    expect(after).toBe(before);
    await db.query('ROLLBACK');
  });
});
