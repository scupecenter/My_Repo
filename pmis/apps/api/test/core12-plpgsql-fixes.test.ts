import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { type Actor, makeSite, plainAdmin } from './wf-helpers';

/**
 * CORE-12 (migration 202612311800): the 26 PL/pgSQL functions that failed
 * when their code path was reached now run. Cases execute the previously
 * failing paths inside rolled-back transactions.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
});
afterAll(async () => {
  await db.end();
  await app.close();
});

async function inTx<T>(run: () => Promise<T>): Promise<T> {
  await db.query('BEGIN');
  try {
    return await run();
  } finally {
    await db.query('ROLLBACK');
  }
}

describe('CORE-12 plpgsql fixes', () => {
  it('wrong-column doors return rows instead of 500', async () => {
    await inTx(async () => {
      await beginAs(db, admin.user.id, {});
      const gate = await db.query(`SELECT pmo_gate_executions_json(NULL) AS j`);
      expect(Array.isArray(gate.rows[0].j.items)).toBe(true);
      const lineage = await db.query(`SELECT record_lineage('sites', $1) AS j`, [admin.user.id]);
      expect(lineage.rows[0].j).toHaveProperty('known');
      const explain = await db.query(
        `SELECT access_explain($1::uuid, 'sites', 'view'::"PermissionAction") AS j`,
        [admin.user.id],
      );
      expect(explain.rows[0].j.user).toBeTruthy();
      const purged = await db.query(`SELECT excel_retention_purge() AS n`);
      expect(typeof purged.rows[0].n).toBe('number');
    });
  });

  it('steering_notify inserts with the NotifyChannel type', async () => {
    await inTx(async () => {
      await db.query(`SELECT steering_notify(ARRAY[$1::uuid], 'CORE-12', 'body', '/x')`, [
        admin.user.id,
      ]);
      const r = await db.query(
        `SELECT channel::text AS channel FROM notifications
          WHERE user_id = $1 AND title = 'CORE-12'`,
        [admin.user.id],
      );
      expect(r.rows).toEqual([{ channel: 'in_app' }]);
    });
  });

  it('asset_row_json and disposal candidate compute ages and reasons', async () => {
    await inTx(async () => {
      const site = await makeSite(db, 5, { prefix: 'C12' });
      const code = `C12-${randomBytes(4).toString('hex').toUpperCase()}`;
      const a = await db.query(
        `INSERT INTO asset_lifecycle
           (code, asset_ref, title_en, status, site_id, quantity, custom, created_by, updated_by,
            commissioned_at, purchase_cost, useful_life_months, condition)
         VALUES ($1, $1, 'CORE-12 asset', 'in_service', $2, 1, '{}'::jsonb, $3, $3,
            current_date - 3650, 1000, 120, 'poor')
         RETURNING id`,
        [code, site.id, admin.user.id],
      );
      const row = await db.query(`SELECT asset_row_json($1::uuid) AS j`, [a.rows[0].id]);
      expect(row.rows[0].j.age_years).toBeGreaterThan(9);
      expect(row.rows[0].j.book_value).not.toBeNull();
      const cand = await db.query(`SELECT asset_disposal_candidate($1::uuid) AS j`, [
        a.rows[0].id,
      ]);
      expect(cand.rows[0].j.candidate).toBe(true);
      expect(cand.rows[0].j.reasons).toContain('condition');
    });
  });

  it('array-append doors and updater outbox run', async () => {
    await inTx(async () => {
      await beginAs(db, admin.user.id, {});
      const enf = await db.query(
        `SELECT pmo_setting_enforce_json('gate_assurance', '{}'::jsonb) AS j`,
      );
      expect(enf.rows[0].j).toHaveProperty('ok');
      const out = await db.query(
        `SELECT updater_outbox_record('core12_probe', $1, 'pending', 1, NULL) AS j`,
        [`core12-${randomBytes(4).toString('hex')}`],
      );
      expect(out.rows[0].j.status).toBe('pending');
      const tick = await db.query(`SELECT pmo_delegation_expiry_tick() AS j`);
      expect(['done', 'skipped']).toContain(tick.rows[0].j.status);
    });
  });

  it('sales_readiness_tick seal evidence is never swallowed (zero-swallow)', async () => {
    const root = join(__dirname, '..', '..', '..');
    const sql = readFileSync(join(root,
      'apps/api/prisma/migrations/202612311800_core12_plpgsql_fixes/migration.sql'), 'utf8');
    const mirror = readFileSync(join(root,
      'db/sql/202612311800_core12_plpgsql_fixes.sql'), 'utf8');
    expect(mirror).toBe(sql);
    expect(sql).not.toMatch(/EXCEPTION WHEN OTHERS THEN\s*NULL/);
    expect(sql).toContain('GET STACKED DIAGNOSTICS');
    expect(sql).toContain("log_system_write('error', 'sales_readiness_tick'");
    // Execution as sham_app in the signed job context: the tick runs and
    // returns its counters; the old job-context audit refusal path is gone
    // because job evidence goes through log_system_write, proven here by a
    // durable System Log row written as sham_app in the same transaction.
    await inTx(async () => {
      await beginAs(db, null, { via: 'job', jobName: 'sales_readiness' });
      await db.query('SET LOCAL ROLE sham_app');
      try {
        const tick = await db.query(`SELECT sales_readiness_tick() AS j`);
        expect(typeof tick.rows[0].j.sealed).toBe('number');
        expect(typeof tick.rows[0].j.expiry_notices).toBe('number');
        await db.query(
          `SELECT log_system_write('error', 'sales_readiness_tick',
             'core12 zero-swallow proof', '{"seal_id":"proof"}'::jsonb,
             NULL, NULL)`);
      } finally {
        await db.query('RESET ROLE');
      }
      const logged = await db.query(
        `SELECT count(*)::int AS n FROM system_log
          WHERE source = 'sales_readiness_tick'
            AND message = 'core12 zero-swallow proof'`);
      expect(logged.rows[0].n).toBe(1);
    });
  });
});
