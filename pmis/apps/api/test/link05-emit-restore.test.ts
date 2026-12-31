import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { plainAdmin, type Actor } from './wf-helpers';

/** LINK-05: every write emits, flag restored, hop guard bounds chains. */
let app: NestExpressApplication; let db: PgClient; let admin: Actor;
beforeAll(async () => { app = await startApp(); db = await superDb(); admin = await plainAdmin(app, db); });
afterAll(async () => { await db.end(); await app.close(); });

describe('LINK-05 emit restore', () => {
  it('100-row import in one transaction queues 100 register events', async () => {
    await db.query('BEGIN');
    try {
      await beginAs(db, admin.user.id, {});
      await db.query(
        `UPDATE settings SET value = value || '{"event_intake":true,"outbox":true}'::jsonb
          WHERE key = 'automation.orchestration'`);
      const ids = (await db.query(
        `INSERT INTO register_records (entity_id, register_key, is_global, is_current, state,
           levels_required, data, created_by)
         SELECT gen_random_uuid(), 'risks', true, true, 'entry', 1,
                jsonb_build_object('link05', g), $1
           FROM generate_series(1, 100) g RETURNING entity_id`,
        [admin.user.id])).rows.map((r) => r.entity_id);
      const n = (await db.query(
        `SELECT count(DISTINCT subject ->> 'entity_id')::int AS n
           FROM automation_event_outbox
          WHERE source = 'register' AND subject ->> 'entity_id' = ANY($1::text[])`,
        [ids])).rows[0].n;
      expect(n).toBe(100);
      const flag = (await db.query(
        `SELECT coalesce(current_setting('app.automation_emit', true), '') AS f`)).rows[0].f;
      expect(flag).not.toBe('1');
    } finally { await db.query('ROLLBACK'); }
  });

  it('a flow-created record emits with hop+1 and the guard stops beyond max depth', async () => {
    await db.query('BEGIN');
    try {
      await beginAs(db, admin.user.id, {});
      await db.query(
        `UPDATE settings SET value = value || '{"event_intake":true,"outbox":true}'::jsonb
          WHERE key = 'automation.orchestration'`);
      const corr = (await db.query(`SELECT gen_random_uuid() AS c`)).rows[0].c;
      await db.query(
        `INSERT INTO register_records (entity_id, register_key, is_global, is_current, state,
           levels_required, data, origin, source, created_by)
         VALUES (gen_random_uuid(), 'risks', true, true, 'entry', 1, '{}'::jsonb,
           jsonb_build_object('automation', jsonb_build_object(
             'flow_id', 'link05-chain', 'correlation_id', $1::text, 'hop_depth', 2)),
           'automation', $2)`,
        [corr, admin.user.id]);
      const ev = (await db.query(
        `SELECT subject FROM automation_event_outbox
          WHERE source = 'register' AND subject ->> 'correlation_id' = $1
          ORDER BY seq DESC LIMIT 1`, [corr])).rows[0];
      expect(ev.subject.hop_depth).toBe(3);
      expect(ev.subject.actor).toBe('automation_flow:link05-chain');
      await db.query('SET LOCAL ROLE sham_app');
      const over = (await db.query(
        `SELECT automation_emit_event('register', 'created',
           jsonb_build_object('correlation_id', $1::text, 'hop_depth', 99,
             'actor', 'automation_flow:other'), 'link05-over-hop') AS r`, [corr])).rows[0].r;
      await db.query('RESET ROLE');
      expect(over.status).toBe('suppressed_hop');
    } finally { await db.query('ROLLBACK'); }
  });
});
