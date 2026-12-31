import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { type Actor, plainAdmin } from './wf-helpers';

/**
 * CON-02 execution proof (not source text): the six seeded-OFF loops are
 * OFF wherever no admin ever touched the row, and connector_loop_activate
 * executed as sham_app stamps rev/updated_by like admin_save_job_registry
 * and refuses without an admin actor or without a reason.
 */
const root = join(__dirname, '..', '..', '..');
const migration = readFileSync(
  join(__dirname, '..', 'prisma', 'migrations', '202612311300_con02_seeded_off_explicit', 'migration.sql'),
  'utf8',
);
const mirror = readFileSync(join(root, 'db', 'sql', '202612311300_con02_seeded_off_explicit.sql'), 'utf8');
const SEEDED_OFF = ['inbound_pull', 'om_connector', 'connector_retry', 'itsm_sync', 'mailbox_sync', 'ai_eval_scheduled'];
const SEEDED_ON = ['teams_dispatch', 'slack_dispatch', 'mobile_push'];

let app: NestExpressApplication; let db: PgClient; let admin: Actor;
beforeAll(async () => { app = await startApp(); db = await superDb(); admin = await plainAdmin(app, db); });
afterAll(async () => { await db.end(); await app.close(); });

async function asApp<T>(run: () => Promise<T>): Promise<T> {
  await db.query('SET LOCAL ROLE sham_app');
  try { return await run(); } finally { await db.query('RESET ROLE'); }
}
async function expectRefused(run: () => Promise<unknown>) {
  await db.query('SAVEPOINT con02_refused');
  await expect(asApp(run)).rejects.toThrow();
  await db.query('ROLLBACK TO SAVEPOINT con02_refused');
}

describe('CON-02 seeded-off explicit (202612311300)', () => {
  it('mirror is byte-identical to the migration', () => {
    expect(mirror).toBe(migration);
  });

  it('seeded states hold in the live registry; untouched OFF loops stay OFF', async () => {
    const rows = (await db.query(
      `SELECT code, is_active, rev, updated_by FROM job_registry WHERE code = ANY($1)`,
      [[...SEEDED_OFF, ...SEEDED_ON]],
    )).rows as Array<{ code: string; is_active: boolean; rev: number; updated_by: string | null }>;
    expect(rows.map((r) => r.code).sort()).toEqual([...SEEDED_OFF, ...SEEDED_ON].sort());
    for (const r of rows.filter((x) => SEEDED_OFF.includes(x.code))) {
      if (r.rev === 0 && r.updated_by === null) expect(r.is_active).toBe(false);
    }
  });

  it('connector_loop_activate as sham_app stamps rev/updated_by and audits', async () => {
    await db.query('BEGIN');
    try {
      // Discover a real connector key -> loop mapping from the database itself.
      const cand = (await db.query(
        `SELECT k, public.connector_loop_code(k) AS code
           FROM unnest(ARRAY['teams','slack','mailbox','itsm','servicenow','zendesk',
                             'inbound','om','connector','ai_eval','mobile']) AS k`,
      )).rows as Array<{ k: string; code: string | null }>;
      const hit = cand.find((c) => c.code && !['ext_sync', 'jira_sync'].includes(c.code));
      expect(hit, 'a connector key mapping to a job_registry loop').toBeTruthy();
      const before = (await db.query(
        `SELECT is_active, rev FROM job_registry WHERE code = $1`, [hit!.code],
      )).rows[0] as { is_active: boolean; rev: number };
      await beginAs(db, admin.user.id, {});
      const out = await asApp(async () => (await db.query(
        `SELECT public.connector_loop_activate($1, $2, 'con02 execution test') AS j`,
        [hit!.k, !before.is_active],
      )).rows[0].j);
      expect(out.loop).toBe(hit!.code);
      expect(out.active).toBe(!before.is_active);
      const after = (await db.query(
        `SELECT is_active, rev, updated_by FROM job_registry WHERE code = $1`, [hit!.code],
      )).rows[0] as { is_active: boolean; rev: number; updated_by: string | null };
      expect(after.is_active).toBe(!before.is_active);
      expect(after.rev).toBe(before.rev + 1);
      expect(after.updated_by).toBe(admin.user.id);
      const audits = (await db.query(
        `SELECT count(*)::int AS n FROM audit_log
          WHERE action = 'connector_loop_activate' AND entity_id = $1`, [hit!.code],
      )).rows[0].n as number;
      expect(audits).toBeGreaterThanOrEqual(1);
      // Refusals inside the same transaction: no reason, then no actor.
      await expectRefused(() => db.query(
        `SELECT public.connector_loop_activate($1, true, '')`, [hit!.k]));
      await beginAs(db, null, {});
      await expectRefused(() => db.query(
        `SELECT public.connector_loop_activate($1, true, 'con02 no actor')`, [hit!.k]));
    } finally {
      await db.query('ROLLBACK');
    }
  });
});
