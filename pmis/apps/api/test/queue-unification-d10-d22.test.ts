import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, superDb } from './helpers';

/**
 * Queues D10/D22 (202701021100): integration_outbox and zoom_sync_queue are
 * updatable views over the one automation_event_outbox. Dedup, claim, ack,
 * retry/backoff, dead-letter, requeue and the connect_meeting FK cascade
 * keep their 9902/99988 semantics; the automation drain never consumes
 * either consumer. Everything runs in a rolled-back transaction.
 */
let db: PgClient;
let adminId: string;
type J = Record<string, any>;
const TAG = `d10d22-${Date.now()}`;

beforeAll(async () => { db = await superDb(); adminId = (await makeAdmin(db)).id; });
afterAll(async () => { await db.end(); });

describe('queue unification D10/D22', () => {
  it('both legacy names are views; survivor is FORCE RLS with the FK cascade', async () => {
    const rows = (await db.query(
      `SELECT relname, relkind FROM pg_class
        WHERE relnamespace = 'public'::regnamespace
          AND relname IN ('integration_outbox', 'zoom_sync_queue') ORDER BY relname`)).rows as J[];
    expect(rows).toEqual([
      { relname: 'integration_outbox', relkind: 'v' },
      { relname: 'zoom_sync_queue', relkind: 'v' },
    ]);
    const fk = (await db.query(
      `SELECT confdeltype FROM pg_constraint
        WHERE conrelid = 'public.automation_event_outbox'::regclass AND contype = 'f'
          AND confrelid = 'public.connect_meetings'::regclass`)).rows as J[];
    expect(fk).toEqual([{ confdeltype: 'c' }]);
  });

  it('D10: pending dedup, claim lease, retry, dead-letter, requeue, ack, re-enqueue', async () => {
    await db.query('BEGIN');
    try {
      await beginAs(db, adminId);
      const key = `record:test-${TAG}`;
      const id1 = (await db.query(
        `SELECT integration_outbox_enqueue('test_register', NULL, 'upsert', '{"a":1}'::jsonb, $1) AS id`,
        [key])).rows[0].id;
      const id2 = (await db.query(
        `SELECT integration_outbox_enqueue('test_register', NULL, 'upsert', '{"a":1}'::jsonb, $1) AS id`,
        [key])).rows[0].id;
      expect(String(id2)).toBe(String(id1));
      const view = (await db.query(
        `SELECT register_key, op, payload, dedupe_key, attempts, processed_at, dead_at
           FROM integration_outbox WHERE id = $1`, [id1])).rows[0] as J;
      expect(view).toMatchObject({
        register_key: 'test_register', op: 'upsert', payload: { a: 1 },
        dedupe_key: key, attempts: 0, processed_at: null, dead_at: null,
      });
      const survivor = (await db.query(
        `SELECT channel, source, event, consumer, status FROM automation_event_outbox
          WHERE dedupe_key = $1`, [`integration_outbox:${id1}`])).rows[0] as J;
      expect(survivor).toMatchObject({
        channel: 'integration', source: 'integration',
        event: 'integration.changed', consumer: 'integration', status: 'pending',
      });

      await beginAs(db, adminId, { jobName: 'integration_fanout' });
      const claimed = (await db.query(`SELECT id, attempts, dedupe_key FROM integration_outbox_claim(500)`)).rows as J[];
      const mine = claimed.find((r) => String(r.id) === String(id1));
      expect(mine).toMatchObject({ attempts: 1, dedupe_key: key });
      expect((await db.query(`SELECT integration_outbox_fail($1::bigint, 'boom') AS s`, [id1])).rows[0].s)
        .toBe('retry');
      await beginAs(db, adminId);
      const afterFail = (await db.query(
        `SELECT attempts, last_error, dead_at, next_attempt_at > now() AS backed_off
           FROM integration_outbox WHERE id = $1`, [id1])).rows[0] as J;
      expect(afterFail).toMatchObject({ attempts: 1, last_error: 'boom', dead_at: null, backed_off: true });

      await db.query(`UPDATE integration_outbox SET attempts = 5, next_attempt_at = now() WHERE id = $1`, [id1]);
      await beginAs(db, adminId, { jobName: 'integration_fanout' });
      await db.query(`SELECT id FROM integration_outbox_claim(500)`);
      expect((await db.query(`SELECT integration_outbox_fail($1::bigint, 'still boom') AS s`, [id1])).rows[0].s)
        .toBe('dead');
      await beginAs(db, adminId);
      const rq = (await db.query(
        `SELECT admin_integration_outbox_requeue($1::bigint, 'retry after fix') AS j`, [id1])).rows[0].j as J;
      expect(rq).toMatchObject({ status: 'queued', dedupe_key: key });
      await beginAs(db, adminId, { jobName: 'integration_fanout' });
      await db.query(`SELECT id FROM integration_outbox_claim(500)`);
      expect((await db.query(`SELECT integration_outbox_done($1::bigint[]) AS n`, [[id1]])).rows[0].n).toBe(1);
      expect((await db.query(`SELECT integration_outbox_done($1::bigint[]) AS n`, [[id1]])).rows[0].n).toBe(0);
      // A processed effect may be enqueued again as a new row (9902).
      await beginAs(db, adminId);
      const id3 = (await db.query(
        `SELECT integration_outbox_enqueue('test_register', NULL, 'upsert', '{"a":1}'::jsonb, $1) AS id`,
        [key])).rows[0].id;
      expect(String(id3)).not.toBe(String(id1));
    } finally {
      await db.query('ROLLBACK');
    }
  }, 120_000);

  it('D22: dedup, failed resurrect, processed never resurrects, claim/mark retry, FK cascade', async () => {
    await db.query('BEGIN');
    try {
      await beginAs(db, adminId);
      await db.query(`UPDATE ext_integration_settings SET enabled = true WHERE kind = 'zoom'`);
      const meeting = (await db.query(
        `INSERT INTO connect_meetings (title, body, starts_at, ends_at, provider, created_by)
         VALUES ($1, '', now() + interval '2 hours', now() + interval '3 hours', 'manual', $2)
         RETURNING id`, [`D22 ${TAG}`, adminId])).rows[0].id as string;
      const dedup = `create:test-${TAG}`;
      const q1 = (await db.query(
        `SELECT zoom_sync_enqueue('create_meeting', $1::uuid, NULL, '{"topic":"t"}'::jsonb, $2) AS id`,
        [meeting, dedup])).rows[0].id;
      const q2 = (await db.query(
        `SELECT zoom_sync_enqueue('create_meeting', $1::uuid, NULL, '{"topic":"t"}'::jsonb, $2) AS id`,
        [meeting, dedup])).rows[0].id;
      expect(q2).toBe(q1);
      const survivor = (await db.query(
        `SELECT channel, source, event, consumer, status, connect_meeting_id
           FROM automation_event_outbox WHERE id = $1`, [q1])).rows[0] as J;
      expect(survivor).toMatchObject({
        channel: 'integration', source: 'zoom', event: 'zoom.create_meeting',
        consumer: 'zoom_sync', status: 'pending', connect_meeting_id: meeting,
      });

      await beginAs(db, adminId, { jobName: 'zoom_sync' });
      const claim = (await db.query(`SELECT zoom_queue_claim(200) AS j`)).rows[0].j as J;
      const item = (claim.items as J[]).find((r) => r.id === q1);
      expect(item).toMatchObject({ kind: 'create_meeting', dedup_key: dedup, status: 'processing' });
      const retry = (await db.query(
        `SELECT zoom_queue_mark($1::uuid, 'failed', 'provider down') AS j`, [q1])).rows[0].j as J;
      expect(retry).toMatchObject({ status: 'queued', attempts: 1, retry_scheduled: true });
      expect(retry.next_attempt_at).not.toBeNull();

      // Terminal failure, then the producer resurrects only the failed row.
      await db.query(`UPDATE zoom_sync_queue SET attempts = 4, next_attempt_at = NULL WHERE id = $1`, [q1]);
      await db.query(`SELECT zoom_queue_claim(200)`);
      const dead = (await db.query(
        `SELECT zoom_queue_mark($1::uuid, 'failed', 'still down') AS j`, [q1])).rows[0].j as J;
      expect(dead).toMatchObject({ status: 'failed', attempts: 5, retry_scheduled: false });
      await beginAs(db, adminId);
      const q3 = (await db.query(
        `SELECT zoom_sync_enqueue('create_meeting', $1::uuid, NULL, '{"topic":"t"}'::jsonb, $2) AS id`,
        [meeting, dedup])).rows[0].id;
      expect(q3).toBe(q1);
      const revived = (await db.query(
        `SELECT status, attempts, note, next_attempt_at FROM zoom_sync_queue WHERE id = $1`, [q1])).rows[0] as J;
      expect(revived).toMatchObject({ status: 'queued', attempts: 0, note: null, next_attempt_at: null });

      // Ack processed; a later duplicate enqueue never resurrects it.
      await beginAs(db, adminId, { jobName: 'zoom_sync' });
      await db.query(`SELECT zoom_queue_claim(200)`);
      const done = (await db.query(
        `SELECT zoom_queue_mark($1::uuid, 'processed', 'created') AS j`, [q1])).rows[0].j as J;
      expect(done).toMatchObject({ status: 'processed', note: 'created' });
      await beginAs(db, adminId);
      await db.query(
        `SELECT zoom_sync_enqueue('create_meeting', $1::uuid, NULL, '{"topic":"t"}'::jsonb, $2)`,
        [meeting, dedup]);
      expect((await db.query(`SELECT status FROM zoom_sync_queue WHERE id = $1`, [q1])).rows[0].status)
        .toBe('processed');

      // FK cascade: deleting the Connect meeting deletes its queue rows.
      await db.query(`DELETE FROM connect_meetings WHERE id = $1`, [meeting]);
      expect((await db.query(`SELECT count(*)::int AS n FROM zoom_sync_queue WHERE id = $1`, [q1])).rows[0].n)
        .toBe(0);
    } finally {
      await db.query('ROLLBACK');
    }
  }, 120_000);
});
