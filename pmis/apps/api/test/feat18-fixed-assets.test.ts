import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, grantProfile, loggedIn, makeUser, startApp, superDb } from './helpers';
import { actor, makeSite, plainAdmin, type Actor } from './wf-helpers';
import { accrualAmount, DEFAULT_MODE, disposalGainLoss, monthlyDepreciation, netBookValue }
  from '../src/finance-hub/fixed-assets';

const root = join(__dirname, '..', '..', '..');
const sql = readFileSync(join(root, 'db/sql/202701011412_feat18_fixed_assets.sql'), 'utf8');
const mirror = readFileSync(join(root,
  'apps/api/prisma/migrations/202701011412_feat18_fixed_assets/migration.sql'), 'utf8');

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
    // Mixed site/project scope is AND, never coalesce either/or.
    expect(sql).not.toContain('FUNCTION public.fa_scope_region');
    expect(sql).toContain('fa_scope_in_regions');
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
        `INSERT INTO asset_lifecycle (code, asset_ref, title_en, condition, status, created_by, updated_by)
         VALUES ('FEAT18-1', 'FEAT18-1', 'FEAT-18 BTS', 'good', 'in_service', $1, $1)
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
      // settings_registry is door-only for sham_app (9639); read the row as owner.
      await db.query('RESET ROLE');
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

describe('V14-02 FEAT-18 authorization under sham_app', () => {
  it('ordinary and contractor refused, cross-region/global refused, scoped and signed job allowed', async () => {
    const ordinary = await makeUser(db, { status: 'active' });
    const ordinaryApi = await loggedIn(app, ordinary);
    expect((await ordinaryApi.call('get',
      '/finance-hub/budget?view=fixed-assets')).status).toBe(403);
    expect((await ordinaryApi.call('post', '/pmo-finance/ledger/entries',
      { fixed_assets_action: 'period_close', code: '2027-02',
        reason: 'v14 ordinary close', status: 'closed' })).status).toBe(403);
    expect((await ordinaryApi.call('post', '/pmo-finance/ledger/entries',
      { fixed_assets_action: 'depreciation_run', period_code: '2027-02',
        reason: 'v14 ordinary run' })).status).toBe(403);
    const scoped = await actor(app, db, { regions: [1], modules: ['finance'],
      grants: [['finance', 'view'], ['finance', 'edit'], ['finance', 'approve']] });
    expect((await scoped.api.call('get',
      '/finance-hub/budget?view=fixed-assets')).status).toBe(200);
    const contractor = await makeUser(db, { status: 'active' });
    await grantProfile(db, contractor.id,
      [['finance', 'view'], ['finance', 'edit'], ['finance', 'approve'], ['finance', 'administer']]);
    const site1 = await makeSite(db, 1);
    const site2 = await makeSite(db, 2);
    await db.query('BEGIN');
    try {
      const asset = (await db.query(
        `INSERT INTO asset_lifecycle (code, asset_ref, title_en, condition, status, created_by, updated_by)
         VALUES ('V14-FA-1', 'V14-FA-1', 'V14 BTS', 'good', 'in_service', $1, $1)
         RETURNING id`, [admin.user.id])).rows[0].id;
      const assetMixed = (await db.query(
        `INSERT INTO asset_lifecycle (code, asset_ref, title_en, condition, status, created_by, updated_by)
         VALUES ('V14-FA-2', 'V14-FA-2', 'V14 BTS mixed', 'good', 'in_service', $1, $1)
         RETURNING id`, [admin.user.id])).rows[0].id;
      const assetSame = (await db.query(
        `INSERT INTO asset_lifecycle (code, asset_ref, title_en, condition, status, created_by, updated_by)
         VALUES ('V14-FA-3', 'V14-FA-3', 'V14 BTS same', 'good', 'in_service', $1, $1)
         RETURNING id`, [admin.user.id])).rows[0].id;
      const proj1 = (await db.query(
        `INSERT INTO projects (code, name_en, region_id)
         VALUES ('V14-FA-P1', 'V14 project region 1', 1) RETURNING id`)).rows[0].id;
      const proj2 = (await db.query(
        `INSERT INTO projects (code, name_en, region_id)
         VALUES ('V14-FA-P2', 'V14 project region 2', 2) RETURNING id`)).rows[0].id;
      const party = (await db.query(
        `INSERT INTO external_parties (name, type, is_active)
         VALUES ('V14 Contractor Co', 'cw_contractor', true) RETURNING id`)).rows[0].id;
      await db.query(
        `INSERT INTO external_identities (user_id, party_id, kind, role_code, status)
         VALUES ($1, $2, 'contractor', 'CONTRACTOR_TEAM_LEADER', 'active')`,
        [contractor.id, party]);
      const refused = async (sql: string, args: unknown[] = []) => {
        await db.query('SAVEPOINT v14_refused');
        await expect(db.query(sql, args))
          .rejects.toThrow(/permission|not in your finance scope|permission denied/);
        await db.query('ROLLBACK TO SAVEPOINT v14_refused');
      };
      const cap = (site: string) => JSON.stringify({ asset_id: asset, cost: 12000,
        trigger_kind: 'manual', site_id: site });
      const acc = (site: string) => JSON.stringify({ period_code: '2027-02',
        basis: 'accepted work', amount: 100, site_id: site });
      const capMixed = (site: string, project: string) => JSON.stringify({
        asset_id: asset, cost: 12000, trigger_kind: 'manual',
        site_id: site, project_id: project });
      const accMixed = (site: string, project: string) => JSON.stringify({
        period_code: '2027-02', basis: 'accepted work', amount: 100,
        site_id: site, project_id: project });
      for (const user of [ordinary.id, contractor.id]) {
        await db.query('RESET ROLE');
        await beginAs(db, user);
        await db.query('SET LOCAL ROLE sham_app');
        await refused('SELECT public.fixed_assets_json() AS j');
        await refused('SELECT public.asset_class_save($1::jsonb, $2) AS j',
          [JSON.stringify({ code: 'V14-CLASS', name_en: 'Radio', life_months: 120 }),
           'V14 refused class']);
        await refused('SELECT public.fa_capitalise($1::jsonb, $2) AS j',
          [cap(site2.id), 'V14 refused capitalise']);
        await refused('SELECT public.fa_depreciation_run($1, $2) AS j',
          ['2027-02', 'V14 refused run']);
        await refused('SELECT public.fa_period_close($1, $2) AS j',
          ['2027-02', 'V14 refused close']);
        await refused('SELECT public.fin_accrual_propose($1::jsonb, $2) AS j',
          [acc(site2.id), 'V14 refused accrual']);
        await refused('SELECT public.fa_require_open_period($1) AS j', ['2027-03']);
      }
      await db.query('RESET ROLE');
      await beginAs(db, scoped.user.id);
      await db.query('SET LOCAL ROLE sham_app');
      await refused('SELECT public.fa_capitalise($1::jsonb, $2) AS j',
        [cap(site2.id), 'V14 cross-region capitalise']);
      await refused('SELECT public.fin_accrual_propose($1::jsonb, $2) AS j',
        [acc(site2.id), 'V14 cross-region accrual']);
      // Mixed scope: own site + other region's project, and the mirror
      // image, are both refused for capitalise and accrual (AND scope).
      await refused('SELECT public.fa_capitalise($1::jsonb, $2) AS j',
        [capMixed(site1.id, proj2), 'V14 mixed capitalise site1 project2']);
      await refused('SELECT public.fa_capitalise($1::jsonb, $2) AS j',
        [capMixed(site2.id, proj1), 'V14 mixed capitalise site2 project1']);
      await refused('SELECT public.fin_accrual_propose($1::jsonb, $2) AS j',
        [accMixed(site1.id, proj2), 'V14 mixed accrual site1 project2']);
      await refused('SELECT public.fin_accrual_propose($1::jsonb, $2) AS j',
        [accMixed(site2.id, proj1), 'V14 mixed accrual site2 project1']);
      const sameAccrual = (await db.query(
        'SELECT public.fin_accrual_propose($1::jsonb, $2) AS j',
        [accMixed(site1.id, proj1), 'V14 same-region accrual'])).rows[0].j;
      expect(Number(sameAccrual.amount)).toBe(100);
      const sameCap = (await db.query(
        'SELECT public.fa_capitalise($1::jsonb, $2) AS j',
        [JSON.stringify({ asset_id: assetSame, cost: 12000,
          trigger_kind: 'manual', site_id: site1.id, project_id: proj1 }),
         'V14 same-region capitalise'])).rows[0].j;
      expect(Number(sameCap.cost)).toBe(12000);
      await refused('SELECT public.fa_depreciation_run($1, $2) AS j',
        ['2027-02', 'V14 scoped run']);
      await refused('SELECT public.fa_period_close($1, $2) AS j',
        ['2027-02', 'V14 scoped close']);
      const own = (await db.query('SELECT public.fa_capitalise($1::jsonb, $2) AS j',
        [cap(site1.id), 'V14 scoped capitalise'])).rows[0].j;
      expect(Number(own.cost)).toBe(12000);
      const visible = (await db.query('SELECT public.fixed_assets_json() AS j')).rows[0].j;
      expect(visible.capitalisations.map((c: { id: string }) => c.id)).toContain(own.id);
      expect(visible.runs).toEqual([]);
      // A mixed row written by an all-regions holder is invisible to the
      // region-1 holder (rows and KPI) and cannot be disposed/approved
      // by them; the all-regions holder still sees it.
      await db.query('RESET ROLE');
      await beginAs(db, admin.user.id);
      await db.query('SET LOCAL ROLE sham_app');
      const mixedCap = (await db.query(
        'SELECT public.fa_capitalise($1::jsonb, $2) AS j',
        [JSON.stringify({ asset_id: assetMixed, cost: 7000, status: 'wip',
          trigger_kind: 'manual', site_id: site1.id, project_id: proj2 }),
         'V14 global mixed capitalise'])).rows[0].j;
      const mixedAccrual = (await db.query(
        'SELECT public.fin_accrual_propose($1::jsonb, $2) AS j',
        [accMixed(site1.id, proj2), 'V14 global mixed accrual'])).rows[0].j;
      const adminVisible = (await db.query(
        'SELECT public.fixed_assets_json() AS j')).rows[0].j;
      expect(adminVisible.capitalisations.map((c: { id: string }) => c.id))
        .toContain(mixedCap.id);
      expect(adminVisible.accruals.map((a: { id: string }) => a.id))
        .toContain(mixedAccrual.id);
      await db.query('RESET ROLE');
      await beginAs(db, scoped.user.id);
      await db.query('SET LOCAL ROLE sham_app');
      const scopedVisible = (await db.query(
        'SELECT public.fixed_assets_json() AS j')).rows[0].j;
      expect(scopedVisible.capitalisations.map((c: { id: string }) => c.id))
        .not.toContain(mixedCap.id);
      expect(scopedVisible.accruals.map((a: { id: string }) => a.id))
        .not.toContain(mixedAccrual.id);
      expect(Number(adminVisible.kpi.wip_total)
        - Number(scopedVisible.kpi.wip_total)).toBeGreaterThanOrEqual(7000);
      await refused('SELECT public.fa_dispose($1, $2, $3) AS j',
        [mixedCap.id, 100, 'V14 mixed dispose']);
      await refused('SELECT public.fin_accrual_transition($1, $2, $3) AS j',
        [mixedAccrual.id, 'approve', 'V14 mixed accrual approve']);
      await db.query('RESET ROLE');
      await beginAs(db, null, { via: 'job', jobName: 'fa_depreciation' });
      await db.query('SET LOCAL ROLE sham_app');
      expect((await db.query('SELECT public.fixed_assets_json() AS j')).rows[0].j.mode)
        .toBe('erp_feed');
      await refused('SELECT public.fa_period_close($1, $2) AS j',
        ['2027-04', 'V14 job close']);
      await db.query('RESET ROLE');
      await beginAs(db, null, { via: 'job', jobName: 'mail_send' });
      await db.query('SET LOCAL ROLE sham_app');
      await refused('SELECT public.fa_depreciation_run($1, $2) AS j',
        ['2027-05', 'V14 wrong job run']);
      await db.query('RESET ROLE');
    } finally { await db.query('ROLLBACK'); }
  });
});
