import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, grantProfile, loggedIn, makeUser, startApp, superDb } from './helpers';
import { actor, makeSite, plainAdmin, type Actor } from './wf-helpers';
import { buildSchedule, invoiceWithinTolerance } from '../src/finance-hub/site-leases';

const root = join(__dirname, '..', '..', '..');
const sql = readFileSync(join(root, 'db/sql/202701011411_feat10_site_leases.sql'), 'utf8');
const mirror = readFileSync(join(root,
  'apps/api/prisma/migrations/202701011411_feat10_site_leases/migration.sql'), 'utf8');

describe('FEAT-10/DOM-30 rules', () => {
  it('yearly rent 12,000 paid quarterly makes four due rows of 3,000', () => {
    const lines = buildSchedule(12000, 'quarterly', 0, 1);
    expect(lines).toHaveLength(4);
    expect(lines.map((l) => l.amount)).toEqual([3000, 3000, 3000, 3000]);
  });
  it('5-year lease with 5% yearly increase creates correct lines', () => {
    const lines = buildSchedule(12000, 'annual', 5, 5);
    expect(lines.map((l) => l.amount)).toEqual([12000, 12600, 13230, 13891.5, 14586.08]);
    expect(invoiceWithinTolerance(3000, 3020, 1)).toBe(true);
    expect(invoiceWithinTolerance(3000, 3100, 1)).toBe(false);
  });
  it('migration+mirror identical; rent payments included; no broad policy', () => {
    expect(mirror).toBe(sql);
    expect(sql).toContain('property.leases');
    expect(sql).toContain('"rent_payments_included": true');
    expect(sql).toContain('FORCE ROW LEVEL SECURITY');
    expect(sql).not.toContain('USING (true)');
  });
});

let app: NestExpressApplication; let db: PgClient; let admin: Actor;
beforeAll(async () => { app = await startApp(); db = await superDb(); admin = await plainAdmin(app, db); });
afterAll(async () => { await db.end(); await app.close(); });

describe('FEAT-10/DOM-30 under sham_app', () => {
  it('12,000 quarterly: 4 due rows, tick drafts invoices, pay updates position', async () => {
    await db.query('BEGIN');
    try {
      const site = (await db.query('SELECT id FROM sites ORDER BY created_at LIMIT 1')).rows[0]?.id;
      expect(site).toBeTruthy();
      await beginAs(db, admin.user.id);
      await db.query('SET LOCAL ROLE sham_app');
      const lease = (await db.query(`SELECT public.site_lease_save($1::jsonb, $2) AS j`,
        [JSON.stringify({ site_id: site, owner_name: 'FEAT10 Owner',
          owner_bank_account: 'LY00FEAT10', start_date: '2026-01-01', end_date: '2027-01-01',
          rent_amount: 12000, currency: 'LYD', payment_frequency: 'quarterly',
          escalation_type: 'none', escalation_pct: 0 }), 'FEAT-10 lease record'])).rows[0].j;
      expect(lease.status).toBe('draft');
      await db.query('SAVEPOINT feat10_self');
      await expect(db.query(`SELECT public.site_lease_approve($1, $2) AS j`,
        [lease.id, 'FEAT-10 self approve'])).rejects.toThrow(/second person/);
      await db.query('ROLLBACK TO SAVEPOINT feat10_self');
      // settings_registry is door-only for sham_app (9639); read the row as owner.
      await db.query('RESET ROLE');
      const row = (await db.query(
        `SELECT default_value, screen, owner_door FROM settings_registry WHERE key = 'property.leases'`)).rows[0];
      expect(row.default_value.rent_payments_included).toBe(true);
      expect(row.screen).toBe('/admin/settings/property/leases');
      expect(row.owner_door).toBe('admin_save_setting');
      await db.query('RESET ROLE');
      await db.query('UPDATE site_leases SET created_by = NULL WHERE id = $1', [lease.id]);
      await db.query('SET LOCAL ROLE sham_app');
      const active = (await db.query(`SELECT public.site_lease_approve($1, $2) AS j`,
        [lease.id, 'FEAT-10 approve lease'])).rows[0].j;
      expect(active.status).toBe('active');
      expect(active.schedule).toHaveLength(4);
      expect(active.schedule.map((s: { amount: string }) => Number(s.amount)))
        .toEqual([3000, 3000, 3000, 3000]);
      const tick = (await db.query('SELECT public.lease_tick() AS j')).rows[0].j;
      expect(tick.draft_invoices).toBeGreaterThanOrEqual(4);
      const check = (await db.query(
        'SELECT public.lease_owner_invoice_check($1, $2) AS j',
        [active.schedule[0].id, 3100])).rows[0].j;
      expect(check.within_tolerance).toBe(false);
      const paid = (await db.query(
        'SELECT public.lease_line_pay($1, $2, $3) AS j',
        [active.schedule[0].id, 3000, 'FEAT-10 pay first quarter'])).rows[0].j;
      expect(paid.status).toBe('paid');
      await db.query('RESET ROLE');
    } finally { await db.query('ROLLBACK'); }
  });
});

describe('V14-02 FEAT-10 authorization under sham_app', () => {
  it('ordinary and contractor refused, cross-region refused, scoped and signed job allowed', async () => {
    const ordinary = await makeUser(db, { status: 'active' });
    const ordinaryApi = await loggedIn(app, ordinary);
    expect((await ordinaryApi.call('get', '/finance-hub/summary?view=leases')).status).toBe(403);
    expect((await ordinaryApi.call('post', '/finance-hub/leases',
      { reason: 'v14 ordinary lease' })).status).toBe(403);
    const scoped = await actor(app, db, { regions: [1], modules: ['property'],
      grants: [['property', 'view'], ['property', 'edit'], ['property', 'approve']] });
    expect((await scoped.api.call('get', '/finance-hub/summary?view=leases')).status).toBe(200);
    // One write door: POST leases with the action in the body. Approve
    // without the property approve permission is refused, an unknown
    // action is a 422, and the retired verb door no longer exists.
    expect((await ordinaryApi.call('post', '/finance-hub/leases',
      { id: '00000000-0000-4000-8000-000000000000', action: 'approve', reason: 'v14 ordinary approve' })).status).toBe(403);
    expect((await scoped.api.call('post', '/finance-hub/leases',
      { id: '00000000-0000-4000-8000-000000000000', action: 'bogus', reason: 'v14 bogus action' })).status).toBe(422);
    expect((await scoped.api.call('post',
      '/finance-hub/leases/00000000-0000-4000-8000-000000000000/approve',
      { reason: 'v14 retired door' })).status).toBe(404);
    const contractor = await makeUser(db, { status: 'active' });
    await grantProfile(db, contractor.id,
      [['property', 'view'], ['property', 'edit'], ['property', 'approve']]);
    const site1 = await makeSite(db, 1);
    const site2 = await makeSite(db, 2);
    const lease = (site: string) => JSON.stringify({ site_id: site,
      owner_name: 'V14 Owner', owner_bank_account: 'LY00V14',
      start_date: '2026-01-01', end_date: '2027-01-01', rent_amount: 12000,
      currency: 'LYD', payment_frequency: 'quarterly',
      escalation_type: 'none', escalation_pct: 0 });
    const share = (site: string) => JSON.stringify({ site_id: site,
      party_name: 'V14 Party', direction: 'in', fee_amount: 100,
      start_date: '2026-01-01', end_date: '2027-01-01' });
    await db.query('BEGIN');
    try {
      const party = (await db.query(
        `INSERT INTO external_parties (name, type, is_active)
         VALUES ('V14 Contractor Co', 'cw_contractor', true) RETURNING id`)).rows[0].id;
      await db.query(
        `INSERT INTO external_identities (user_id, party_id, kind, role_code, status)
         VALUES ($1, $2, 'contractor', 'CONTRACTOR_TEAM_LEADER', 'active')`,
        [contractor.id, party]);
      const refused = async (sql: string, args: unknown[] = []) => {
        await db.query('SAVEPOINT v14_refused');
        await expect(db.query(sql, args)).rejects.toThrow(/permission|not in your property scope/);
        await db.query('ROLLBACK TO SAVEPOINT v14_refused');
      };
      for (const user of [ordinary.id, contractor.id]) {
        await db.query('RESET ROLE');
        await beginAs(db, user);
        await db.query('SET LOCAL ROLE sham_app');
        await refused('SELECT public.leases_json() AS j');
        await refused('SELECT public.site_lease_save($1::jsonb, $2) AS j',
          [lease(site2.id), 'V14 refused lease']);
        await refused('SELECT public.sharing_agreement_save($1::jsonb, $2) AS j',
          [share(site2.id), 'V14 refused sharing']);
        await refused('SELECT public.lease_tick() AS j');
      }
      await db.query('RESET ROLE');
      await beginAs(db, scoped.user.id);
      await db.query('SET LOCAL ROLE sham_app');
      await refused('SELECT public.site_lease_save($1::jsonb, $2) AS j',
        [lease(site2.id), 'V14 cross-region lease']);
      await refused('SELECT public.sharing_agreement_save($1::jsonb, $2) AS j',
        [share(site2.id), 'V14 cross-region sharing']);
      await refused('SELECT public.lease_tick() AS j');
      const own = (await db.query('SELECT public.site_lease_save($1::jsonb, $2) AS j',
        [lease(site1.id), 'V14 scoped lease'])).rows[0].j;
      expect(own.status).toBe('draft');
      const visible = (await db.query('SELECT public.leases_json() AS j')).rows[0].j;
      expect(visible.leases.map((l: { id: string }) => l.id)).toContain(own.id);
      await db.query('RESET ROLE');
      await beginAs(db, null, { via: 'job', jobName: 'lease_tick' });
      await db.query('SET LOCAL ROLE sham_app');
      expect((await db.query('SELECT public.lease_tick() AS j')).rows[0].j)
        .toHaveProperty('draft_invoices');
      await db.query('RESET ROLE');
      await beginAs(db, null, { via: 'job', jobName: 'mail_send' });
      await db.query('SET LOCAL ROLE sham_app');
      await refused('SELECT public.lease_tick() AS j');
      await db.query('RESET ROLE');
    } finally { await db.query('ROLLBACK'); }
  });
});
