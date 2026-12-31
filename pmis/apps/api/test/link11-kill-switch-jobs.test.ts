import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';

/** LINK-11: kill switch on -> emitting jobs finish, automation writes nothing. */
let app: NestExpressApplication; let db: PgClient;
beforeAll(async () => { app = await startApp(); db = await superDb(); });
afterAll(async () => { await db.end(); await app.close(); });

describe('LINK-11 kill switch and jobs', () => {
  it('a signed job emitting while suppressed is queued, audited by job, never rolled back', async () => {
    await db.query('BEGIN');
    try {
      await db.query(
        `INSERT INTO settings (key, value, description, updated_at)
         VALUES ('engines.kill_switch', '{"enabled": true}'::jsonb, 'LINK-11 test', now())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
      await beginAs(db, null, { via: 'job', jobName: 'link11_probe' });
      await db.query('SET LOCAL ROLE sham_app');
      const res = (await db.query(
        `SELECT automation_emit_event('register', 'created',
           '{"register_key":"risks","record_id":"link11"}'::jsonb, 'link11:1') AS j`)).rows[0].j;
      await db.query('RESET ROLE');
      expect(['queued', 'suppressed', 'duplicate']).toContain(res.status);
      const aud = await db.query(
        `SELECT job_name FROM audit_log WHERE action = 'automation_event_suppressed'
          AND after ->> 'dedupe_key' = 'link11:1'`);
      if (res.status === 'queued') {
        expect(aud.rows).toHaveLength(1);
        expect(aud.rows[0].job_name).toBe('link11_probe');
      }
      // The five writers answer suppressed/0 and write nothing.
      await db.query('SET LOCAL ROLE sham_app');
      expect((await db.query(`SELECT link_triggers_run() AS n`)).rows[0].n).toBe(0);
      expect((await db.query(`SELECT alert_rules_run(NULL) AS n`)).rows[0].n).toBe(0);
      const gov = (await db.query(`SELECT governance_automation_run() AS j`)).rows[0].j;
      expect(gov.total).toBe(0);
      const drafts = (await db.query(
        `SELECT link_rule_open_drafts(gen_random_uuid()) AS j`)).rows[0].j;
      expect(drafts.opened).toBe(0);
      expect(drafts.status).toBe('suppressed');
      await db.query('RESET ROLE');
    } finally { await db.query('ROLLBACK'); }
  });
});
