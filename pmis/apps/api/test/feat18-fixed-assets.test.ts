import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { plainAdmin, type Actor } from './wf-helpers';
import { accrualAmount, DEFAULT_MODE, disposalGainLoss, monthlyDepreciation, netBookValue }
  from '../src/finance-hub/fixed-assets';

const root = join(__dirname, '..', '..', '..');
const sql = readFileSync(join(root, 'db/sql/202701010104_feat18_fixed_assets.sql'), 'utf8');
const mirror = readFileSync(join(root,
  'apps/api/prisma/migrations/202701010104_feat18_fixed_assets/migration.sql'), 'utf8');

describe('FEAT-18 rules', () => {
  it('a 120-month asset of 12,000 depreciates 100 per month', () => {
    expect(monthlyDepreciation(12000, 120, 0, 'straight_line', 0)).toBe(100);
    expect(netBookValue(12000, 100)).toBe(11900);
    expect(accrualAmount(5000, 3200)).toBe(1800);
    expect(disposalGainLoss(12000, 6000, 7000)).toBe(1000);
    expect(DEFAULT_MODE).toBe('erp_feed');
  });
  it('migration+mirror identical; ERP feed default; no broad policy', () => {
    expect(mirror).toBe(sql);
    expect(sql).toContain('finance.fixed_assets');
    expect(sql).toContain('"mode": "erp_feed"');
    expect(sql).toContain('FORCE ROW LEVEL SECURITY');
    expect(sql).not.toContain('USING (true)');
  });
});

let app: NestExpressApplication; let db: PgClient; let admin: Actor;
beforeAll(async () => { app = await startApp(); db = await superDb(); admin = await plainAdmin(app, db); });
afterAll(async () => { await db.end(); await app.close(); });

describe('FEAT-18 under sham_app', () => {
  it('capitalise 12,000/120mo, run = 100, no double post, closed period refuses', async () => {
    await db.query('BEGIN');
    try {
      const asset = (await db.query(
        `INSERT INTO asset_lifecycle (code, asset_ref, title_en, condition, status, created_by)
         VALUES ('FEAT18-1', 'FEAT18-1', 'FEAT-18 BTS', 'good', 'in_service', $1)
         RETURNING id`, [admin.user.id])).rows[0].id;
      await beginAs(db, admin.user.id);
      await db.query('SET LOCAL ROLE sham_app');
      const cls = (await db.query(`SELECT public.asset_class_save($1::jsonb, $2) AS j`,
        [JSON.stringify({ code: 'FEAT18-CLASS', name_en: 'Radio', life_months: 120,
          method: 'straight_line', salvage_pct: 0, expense_gl_account: '6100' }),
         'FEAT-18 asset class'])).rows[0].j;
      const cap = (await db.query(`SELECT public.fa_capitalise($1::jsonb, $2) AS j`,
        [JSON.stringify({ asset_id: asset, asset_class_id: cls.id, cost: 12000,
          currency: 'LYD', trigger_kind: 'on_air' }), 'FEAT-18 capitalise on air'])).rows[0].j;
      expect(Number(cap.cost)).toBe(12000);
      const run = (await db.query(`SELECT public.fa_depreciation_run($1, $2) AS j`,
        ['2027-01', 'FEAT-18 January run'])).rows[0].j;
      expect(run.mode).toBe('erp_feed');
      const line = run.lines.find((l: { asset_id: string }) => l.asset_id === asset);
      expect(Number(line.amount)).toBe(100);
      await db.query('SAVEPOINT feat18_refused');
      await expect(db.query(`SELECT public.fa_depreciation_run($1, $2) AS j`,
        ['2027-01', 'FEAT-18 duplicate run'])).rejects.toThrow(/cannot be posted twice/);
      await db.query('ROLLBACK TO SAVEPOINT feat18_refused');
      await db.query('SAVEPOINT feat18_self');
      await expect(db.query(`SELECT public.fa_run_post($1, $2) AS j`,
        [run.id, 'FEAT-18 self post'])).rejects.toThrow(/second person/);
      await db.query('ROLLBACK TO SAVEPOINT feat18_self');
      const row = (await db.query(
        `SELECT default_value, screen, owner_door FROM settings_registry WHERE key = 'finance.fixed_assets'`)).rows[0];
      expect(row.default_value.mode).toBe('erp_feed');
      expect(row.default_value.modes).toEqual(['erp_feed', 'system']);
      expect(row.screen).toBe('/settings/finance/fixed-assets');
      expect(row.owner_door).toBe('admin_save_setting');
      await db.query('RESET ROLE');
      await db.query('UPDATE fa_depreciation_runs SET created_by = NULL WHERE id = $1', [run.id]);
      await db.query('SET LOCAL ROLE sham_app');
      const exported = (await db.query(`SELECT public.fa_run_post($1, $2) AS j`,
        [run.id, 'FEAT-18 export journal to ERP'])).rows[0].j;
      expect(exported.status).toBe('exported');
      expect(exported.journal.length).toBeGreaterThan(0);
      await db.query('SAVEPOINT feat18_again');
      await expect(db.query(`SELECT public.fa_run_post($1, $2) AS j`,
        [run.id, 'FEAT-18 post again'])).rejects.toThrow(/cannot be posted twice/);
      await db.query('ROLLBACK TO SAVEPOINT feat18_again');
      const accrual = (await db.query(`SELECT public.fin_accrual_propose($1::jsonb, $2) AS j`,
        [JSON.stringify({ period_code: '2027-01', basis: 'accepted work minus invoices',
          accepted_work: 5000, invoiced: 3200 }), 'FEAT-18 accrual'])).rows[0].j;
      expect(Number(accrual.amount)).toBe(1800);
      await db.query(`SELECT public.fa_period_close($1, $2) AS j`,
        ['2027-01', 'FEAT-18 close January']);
      await db.query('SAVEPOINT feat18_late');
      await expect(db.query(`SELECT public.fin_accrual_propose($1::jsonb, $2) AS j`,
        [JSON.stringify({ period_code: '2027-01', basis: 'late accrual', amount: 10 }),
         'FEAT-18 late accrual'])).rejects.toThrow(/closed and refuses/);
      await db.query('ROLLBACK TO SAVEPOINT feat18_late');
      await db.query('RESET ROLE');
    } finally { await db.query('ROLLBACK'); }
  });
});
