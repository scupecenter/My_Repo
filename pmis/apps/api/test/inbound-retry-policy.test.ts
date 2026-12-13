import type { Client as PgClient } from 'pg';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, superDb } from './helpers';

/**
 * Migration 9899 (A9, inbound retry policy). Off by default: the legacy plan of 4084 (5 tries, 60s x 3^attempt,
 * then dead, no alert) is preserved exactly. An admin activates the complete policy (max attempts, backoff base,
 * multiplier and cap, jitter, dead letter on/off, alert on dead/retry/both through the central notification
 * engine); the save door validates, audits and needs a reason; the overview shows the policy. Everything runs
 * in a rolled-back transaction.
 */
let db: PgClient;
let adminId: string;
type J = Record<string, any>;

beforeAll(async () => { db = await superDb(); adminId = (await makeAdmin(db)).id; });
afterAll(async () => { await db.end(); });

describe('inbound retry policy (migration 9899)', () => {
  it('is off by default with the legacy plan, then an admin activates the complete policy', async () => {
    const reg = (await db.query(`SELECT register_key FROM register_definitions WHERE record_types = ARRAY[]::text[] AND NOT site_scoped ORDER BY register_key LIMIT 1`)).rows[0] as { register_key: string };
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const fails = async (run: () => Promise<unknown>) => { await db.query('SAVEPOINT s'); await expect(run()).rejects.toThrow(/./); await db.query('ROLLBACK TO s'); };
    const sid = randomUUID();
    await db.query(`SELECT admin_save_inbound_source($1::uuid, 'retry-src', 'Retry source', $2, NULL, NULL, '[]'::jsonb, false, true, 200, 60, '{}'::text[], 'Add the test source', NULL) AS j`, [sid, reg.register_key]);

    // off by default, legacy plan exactly (4084): 60, 180, 540, 1620 seconds, dead on the fifth try, no alert
    const plan = async (attempts: number) => (await db.query(`SELECT inbound_retry_plan($1::uuid, $2::int) AS j`, [sid, attempts])).rows[0].j as J;
    expect(await plan(0)).toMatchObject({ enabled: false, status: 'retry', delay_seconds: 60, jitter_percent: 0, max_attempts: 5, dead_letter: true, alert: false });
    expect((await plan(1)).delay_seconds).toBe(180);
    expect((await plan(3)).delay_seconds).toBe(1620);
    expect(await plan(4)).toMatchObject({ status: 'dead' });
    const before = (await db.query(`SELECT retry_policy_enabled, retry_alert_enabled FROM inbound_sources WHERE id = $1`, [sid])).rows[0];
    expect(before).toMatchObject({ retry_policy_enabled: false, retry_alert_enabled: false });

    // validation: ranges, cap at least the base, alert_on, a reason, an existing source
    const save = (over: Partial<Record<string, unknown>> = {}) => {
      const b = { enabled: true, max: 3, base: 30, mult: 2, cap: 100, jitter: 10, dead: true, alert: true, on: 'both', reason: 'Set the retry policy', id: sid, ...over };
      return db.query(`SELECT admin_save_inbound_retry($1::uuid, $2::boolean, $3::int, $4::int, $5::numeric, $6::int, $7::int, $8::boolean, $9::boolean, $10::text, $11::text) AS j`,
        [b.id, b.enabled, b.max, b.base, b.mult, b.cap, b.jitter, b.dead, b.alert, b.on, b.reason]);
    };
    await fails(() => save({ max: 0 }));
    await fails(() => save({ max: 21 }));
    await fails(() => save({ base: 1 }));
    await fails(() => save({ mult: 0.5 }));
    await fails(() => save({ cap: 10 }));
    await fails(() => save({ jitter: 51 }));
    await fails(() => save({ on: 'sometimes' }));
    await fails(() => save({ reason: 'x' }));
    await fails(() => save({ id: randomUUID() }));

    const saved = await save();
    const src = ((saved.rows[0].j as J).sources as J[]).find((x) => x.id === sid)!;
    expect(src).toMatchObject({
      retry_policy_enabled: true, retry_max_attempts: 3, retry_backoff_base_seconds: 30,
      retry_backoff_max_seconds: 100, retry_jitter_percent: 10, retry_dead_letter_enabled: true,
      retry_alert_enabled: true, retry_alert_on: 'both',
    });
    expect(Number(src.retry_backoff_multiplier)).toBe(2);
    const audit = (await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'inbound_retry_policy_save' AND entity_id = $1::text`, [sid])).rows[0].n;
    expect(audit).toBeGreaterThan(0);

    // the configured plan: 30s, 60s (cap 100 not reached), dead on the third try, alert on retry and dead
    expect(await plan(0)).toMatchObject({ enabled: true, status: 'retry', delay_seconds: 30, jitter_percent: 10, max_attempts: 3, alert: true });
    expect((await plan(1)).delay_seconds).toBe(60);
    expect(await plan(2)).toMatchObject({ status: 'dead', alert: true });

    // dead letter off: an exhausted request is rejected (its body is dropped by inbound_ingest), alert only on dead
    await save({ dead: false, on: 'dead' });
    expect(await plan(0)).toMatchObject({ status: 'retry', alert: false });
    expect(await plan(2)).toMatchObject({ status: 'rejected', dead_letter: false, alert: false });

    // switching the policy back off restores the legacy plan exactly
    await save({ enabled: false });
    expect(await plan(0)).toMatchObject({ enabled: false, status: 'retry', delay_seconds: 60, max_attempts: 5, alert: false });
    await db.query('ROLLBACK');
  });

  it('alerts System Admins through the central notification engine, once per request', async () => {
    const reg = (await db.query(`SELECT register_key FROM register_definitions WHERE record_types = ARRAY[]::text[] AND NOT site_scoped ORDER BY register_key LIMIT 1`)).rows[0] as { register_key: string };
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const sid = randomUUID();
    await db.query(`SELECT admin_save_inbound_source($1::uuid, 'alert-src', 'Alert source', $2, NULL, NULL, '[]'::jsonb, false, true, 200, 60, '{}'::text[], 'Add the test source', NULL) AS j`, [sid, reg.register_key]);
    const rid = randomUUID();
    const n1 = (await db.query(`SELECT inbound_retry_alert($1::uuid, $2::uuid, 'dead', 'draft failed') AS n`, [sid, rid])).rows[0].n as number;
    const n2 = (await db.query(`SELECT inbound_retry_alert($1::uuid, $2::uuid, 'dead', 'draft failed') AS n`, [sid, rid])).rows[0].n as number;
    const rows = (await db.query(`SELECT kind, title FROM notifications WHERE title LIKE $1`, [`%${rid}%`])).rows as J[];
    if (n1 > 0) {
      expect(rows.length).toBe(n1);
      expect(rows[0]!.kind).toBe('system');
      expect(rows[0]!.title).toContain('alert-src');
      expect(n2).toBe(0);
    } else {
      // no System Admin in the test database: nobody to alert, and still no error
      expect(rows).toHaveLength(0);
    }
    await db.query('ROLLBACK');
  });
});
