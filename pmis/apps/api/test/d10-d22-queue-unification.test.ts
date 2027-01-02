import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, superDb } from './helpers';

/**
 * D10 + D22 (202701021100): integration_outbox and zoom_sync_queue are no
 * longer physical queues. Their rows, doors and dedupe semantics live on
 * the one automation_event_outbox (consumers integration / zoom_sync);
 * the old names are updatable views only.
 */
const root = join(__dirname, '..', '..', '..', '..');
const mig = '202701021100_d10_d22_queue_unification';
const sql = readFileSync(
  join(root, 'apps/api/prisma/migrations', mig, 'migration.sql'), 'utf8');
const mirror = readFileSync(join(root, 'db/sql', `${mig}.sql`), 'utf8');

let db: PgClient;
let adminId: string;
type J = Record<string, any>;
const TAG = `${Date.now()}`;

beforeAll(async () => { db = await superDb(); adminId = (await makeAdmin(db)).id; });
afterAll(async () => { await db.end(); });

describe('D10/D22 queue unification (static)', () => {
  it('migration mirror is byte-identical and drops both physical queues', () => {
    expect(mirror).toBe(sql);
    expect(sql).toContain('DROP TABLE public.integration_outbox');
    expect(sql).toContain('DROP TABLE public.zoom_sync_queue');
    expect(sql).toContain('CREATE OR REPLACE VIEW public.integration_outbox');
    expect(sql).toContain('CREATE OR REPLACE VIEW public.zoom_sync_queue');
  });

  it('one physical queue, explicit consumers, FK cascade kept', () => {
    expect(sql).toContain("'integration', 'integration'");
    expect(sql).toContain("'integration', 'zoom_sync'");
    expect(sql).toContain('ON UPDATE CASCADE ON DELETE CASCADE');
    expect(sql).toContain('connect_meeting_id');
    expect(sql).toContain('decision_id');
    expect(sql).toContain('zoom_kind');
    expect(sql).not.toContain('CREATE POLICY');
  });
});

describe('D10/D22 queue unification (live doors, rolled back)', () => {
  it('integration dedupe/claim/retry/done/re-enqueue and zoom dedupe/claim/retry/dead/requeue', async () => {
    await db.query('BEGIN');
    try {
      await beginAs(db, adminId);
      // The old names are views; the one outbox is the only physical queue.
      const kinds = (await db.query(
        `SELECT relname, relkind FROM pg_class
          WHERE relnamespace = 'public'::regnamespace
            AND relname IN ('integration_outbox', 'zoom_sync_queue', 'automation_event_outbox')`)).rows as J[];
      expect(Object.fromEntries(kinds.map((r) => [r.relname, r.relkind])))
        .toEqual({ integration_outbox: 'v', zoom_sync_queue: 'v', automation_event_outbox: 'r' });

      // D10: one pending row per dedupe_key.
      const key = `d10-test-${TAG}`;
      const first = (await db.query(
        `SELECT integration_outbox_enqueue('sites', NULL, 'upsert', '{"a":1}'::jsonb, $1) AS id`,
        [key])).rows[0].id;
      const again = (await db.query(
        `SELECT integration_outbox_enqueue('sites', NULL, 'upsert', '{"a":1}'::jsonb, $1) AS id`,
        [key])).rows[0].id;
      expect(String(again)).toBe(String(first));
      const physical = (await db.query(
        `SELECT consumer, channel, source, integration_register_key, integration_op
           FROM automation_event_outbox WHERE seq = $1`, [first])).rows[0] as J;
      expect(physical).toMatchObject({
        consumer: 'integration', channel: 'integration', source: 'integration',
        integration_register_key: 'sites', integration_op: 'upsert',
      });

      // Claim counts the attempt; fail backs off; done is idempotent; the
      // same effect after done is a new row, never suppressed by history.
      await beginAs(db, adminId, { jobName: 'integration_fanout' });
      const claimed = (await db.query(
        `SELECT id, attempts, dedupe_key FROM integration_outbox_claim(500)`)).rows as J[];
      const mine = claimed.find((r) => String(r.id) === String(first));
      expect(mine).toMatchObject({ attempts: 1, dedupe_key: key });
      expect((await db.query(
        `SELECT integration_outbox_fail($1::bigint, 'boom') AS s`, [first])).rows[0].s)
        .toBe('retry');
      await db.query(`UPDATE integration_outbox SET next_attempt_at = now() WHERE id = $1`, [first]);
      await db.query(`SELECT id FROM integration_outbox_claim(500)`);
      expect((await db.query(
        `SELECT integration_outbox_done($1::bigint[]) AS n`, [[first]])).rows[0].n).toBe(1);
      expect((await db.query(
        `SELECT integration_outbox_done($1::bigint[]) AS n`, [[first]])).rows[0].n).toBe(0);
      await beginAs(db, adminId);
      const reEnq = (await db.query(
        `SELECT integration_outbox_enqueue('sites', NULL, 'upsert', '{"a":1}'::jsonb, $1) AS id`,
        [key])).rows[0].id;
      expect(String(reEnq)).not.toBe(String(first));

      // D22: one row per dedup_key forever; failed terminal requeues.
      await db.query(
        `UPDATE ext_integration_settings SET enabled = true WHERE kind = 'zoom'`);
      const meeting = (await db.query(
        `INSERT INTO connect_meetings (title, body, starts_at, ends_at, provider, created_by)
         VALUES ($1, '', now() + interval '2 hours', now() + interval '3 hours', 'zoom', $2)
         RETURNING id`, [`D22 ${TAG}`, adminId])).rows[0].id as string;
      const dedup = `create:${meeting}`;
      const z1 = (await db.query(
        `SELECT zoom_queue_enqueue('create_meeting', $1::uuid, NULL,
           '{"topic":"t"}'::jsonb, $2) AS id`, [meeting, dedup])).rows[0].id;
      const z2 = (await db.query(
        `SELECT zoom_queue_enqueue('create_meeting', $1::uuid, NULL,
           '{"topic":"t"}'::jsonb, $2) AS id`, [meeting, dedup])).rows[0].id;
      expect(z2).toBe(z1);
      const zPhysical = (await db.query(
        `SELECT consumer, zoom_kind, connect_meeting_id FROM automation_event_outbox WHERE id = $1`,
        [z1])).rows[0] as J;
      expect(zPhysical).toMatchObject({
        consumer: 'zoom_sync', zoom_kind: 'create_meeting', connect_meeting_id: meeting,
      });

      await beginAs(db, adminId, { jobName: 'zoom_sync' });
      const zClaim = (await db.query(`SELECT zoom_queue_claim(200) AS j`)).rows[0].j as J;
      expect((zClaim.items as J[]).some((i) => i.id === z1 && i.kind === 'create_meeting')).toBe(true);
      const zFail = (await db.query(
        `SELECT zoom_queue_mark($1::uuid, 'failed', 'transient') AS j`, [z1])).rows[0].j as J;
      expect(zFail).toMatchObject({ status: 'queued', attempts: 1, retry_scheduled: true });
      expect(zFail.next_attempt_at).not.toBeNull();
      await db.query(`UPDATE zoom_sync_queue SET next_attempt_at = now() WHERE id = $1`, [z1]);
      await db.query(`SELECT zoom_queue_claim(200)`);
      const zDone = (await db.query(
        `SELECT zoom_queue_mark($1::uuid, 'processed', 'created') AS j`, [z1])).rows[0].j as J;
      expect(zDone).toMatchObject({ status: 'processed', attempts: 1 });
      // Processed dedup never requeues and never duplicates.
      await beginAs(db, adminId);
      const z3 = (await db.query(
        `SELECT zoom_queue_enqueue('create_meeting', $1::uuid, NULL,
           '{"topic":"t"}'::jsonb, $2) AS id`, [meeting, dedup])).rows[0].id;
      expect(z3).toBe(z1);
      expect((await db.query(
        `SELECT status FROM zoom_sync_queue WHERE id = $1`, [z1])).rows[0].status)
        .toBe('processed');

      // Terminal failure (5 attempts) parks failed; re-enqueue requeues it.
      const deadDedup = `decision:d22-dead-${TAG}`;
      const d1 = (await db.query(
        `SELECT zoom_queue_enqueue('decision_link', $1::uuid, gen_random_uuid(),
           '{"decision":"x"}'::jsonb, $2) AS id`, [meeting, deadDedup])).rows[0].id;
      await beginAs(db, adminId, { jobName: 'zoom_sync' });
      let mark: J = {};
      for (let i = 0; i < 5; i++) {
        mark = (await db.query(
          `SELECT zoom_queue_mark($1::uuid, 'failed', 'still failing') AS j`, [d1])).rows[0].j as J;
      }
      expect(mark).toMatchObject({ status: 'failed', attempts: 5, retry_scheduled: false });
      await beginAs(db, adminId);
      const d2 = (await db.query(
        `SELECT zoom_queue_enqueue('decision_link', $1::uuid, NULL,
           '{"decision":"x"}'::jsonb, $2) AS id`, [meeting, deadDedup])).rows[0].id;
      expect(d2).toBe(d1);
      expect((await db.query(
        `SELECT status, attempts FROM zoom_sync_queue WHERE id = $1`, [d1])).rows[0])
        .toMatchObject({ status: 'queued', attempts: 0 });

      // FK cascade: deleting the Connect meeting deletes its queued zoom work.
      await db.query(`DELETE FROM connect_meetings WHERE id = $1`, [meeting]);
      expect((await db.query(
        `SELECT count(*)::int AS n FROM zoom_sync_queue WHERE connect_meeting_id = $1`,
        [meeting])).rows[0].n).toBe(0);
    } finally {
      await db.query('ROLLBACK');
    }
  }, 120_000);
});
