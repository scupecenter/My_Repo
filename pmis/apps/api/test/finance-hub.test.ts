import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { releaseUiFeaturesLock, startApp, superDb, uiFeaturesLock } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, makeSite, plainAdmin } from './wf-helpers';
import { putUiFeatures } from './ui-features-write';

/**
 * Migration 0406, contract 0.15.361: the Finance hub. The setting section finance_hub of ui.features is closed and complete; GET /finance-hub/summary
 * answers every signed-in user; a register whose module the caller cannot view is null; the counted rows are the rows the register screen would show
 * (module, regions, latest version); advance amounts follow fin_amounts_visible (an admin sees them, a custodian-less viewer does not).
 */
let app: NestExpressApplication;
let db: PgClient;
let uiLock: PgClient;
let admin: Actor;
let plain: Actor;

beforeAll(async () => {
  // Serialise with the other suites that write the shared ui.features row (see helpers).
  uiLock = await uiFeaturesLock();
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  plain = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [4], modules: null });
}, 600_000);   // waiting for the ui.features lock can outlast the 120 s hook timeout
afterAll(async () => {
  await putUiFeatures(admin, { sections: { finance_hub: { widgets: { advances: true, invoices: true, quick_links: true, templates: true, controls: true, outstanding: true }, settle_warn_days: 30, aging_days: [30, 60], block_payment: false, match_tolerance_pct: 5 } }, reason: 'Back to the default' });
  await db.end();
  await app.close();
  await releaseUiFeaturesLock(uiLock);
});

const codes = (res: { body: any }): string[] => (res.body.errors ?? []).map((e: { path: string; code: string }) => `${e.path}:${e.code}`).sort();
const HUB = { widgets: { advances: true, invoices: false, quick_links: true, templates: true }, settle_warn_days: 45, aging_days: [15, 90] };

describe('Finance hub', () => {
  it('validates the finance_hub section: closed, complete, known keys and ranges', async () => {
    const bad = await putUiFeatures(admin, { sections: { finance_hub: { widgets: { advances: 'yes' }, settle_warn_days: 0, aging_days: [60, 30] } }, reason: 'Bad hub' });
    expect(bad.status).toBe(422);
    expect(codes(bad).every((c) => c.startsWith('/sections/finance_hub'))).toBe(true);
    expect(codes(bad).length).toBeGreaterThan(0);
    const unknown = await putUiFeatures(admin, { sections: { finance_hub: { widgets: { balances: true } } }, reason: 'Unknown widget' });
    expect(unknown.status).toBe(422);
    const ok = await putUiFeatures(admin, { sections: { finance_hub: HUB }, reason: 'Set the hub thresholds' });
    expect(ok.status).toBe(200);
    expect(ok.body.sections.finance_hub).toMatchObject(HUB);
    // 1020: the aging bounds are a list of 2 to 6 ascending bounds
    const four = await admin.api.call('put', '/settings/ui-features', { sections: { finance_hub: { ...HUB, aging_days: [10, 30, 60, 120] } }, reason: 'Four aging bounds' }, { 'If-Match': String(ok.headers.etag) });
    expect(four.status).toBe(200);
    expect(four.body.sections.finance_hub.aging_days).toEqual([10, 30, 60, 120]);
    for (const bad of [[30], [1, 2, 3, 4, 5, 6, 7], [30, 30, 60], [60, 30, 90]]) {
      const r = await admin.api.call('put', '/settings/ui-features', { sections: { finance_hub: { ...HUB, aging_days: bad } }, reason: 'Bad aging bounds' }, { 'If-Match': String(four.headers.etag) });
      expect(r.status).toBe(422);
    }
    const back = await admin.api.call('put', '/settings/ui-features', { sections: { finance_hub: HUB }, reason: 'Back to two bounds' }, { 'If-Match': String((await admin.api.call('get', '/settings/ui-features')).headers.etag) });
    expect(back.status).toBe(200);
    expect((await putUiFeatures(plain, { sections: { finance_hub: HUB }, reason: 'No' })).status).toBe(403);
  });

  it('cost card (1062): the budget per package is validated against the BOQ packages, and the summary carries the derived cost', async () => {
    const cur = await admin.api.call('get', '/settings/ui-features');
    const tag = { 'If-Match': String(cur.headers.etag) };
    const bad = await admin.api.call('put', '/settings/ui-features', { sections: { finance_hub: { ...HUB, cost_budget: { NotAPackage: 5, Civil: -1 } } }, reason: 'Bad budget' }, tag);
    expect(bad.status).toBe(422);
    expect(codes(bad).every((c) => c.startsWith('/sections/finance_hub/cost_budget'))).toBe(true);
    const ok = await admin.api.call('put', '/settings/ui-features', { sections: { finance_hub: { ...HUB, widgets: { ...HUB.widgets, cost: true }, cost_budget: { Civil: 1000 } } }, reason: 'Set the budget' }, tag);
    expect(ok.status).toBe(200);
    const sum = await admin.api.call('get', '/finance-hub/summary');
    expect(sum.status).toBe(200);
    expect(sum.body.cost.packages.find((x: { package: string }) => x.package === 'Civil')).toMatchObject({ budget: 1000, baseline: 0, invoiced: 0, forecast: 0 });
  });

  it('cost and invoices totals pass the project door (12312), guarded before it lands', () => {
    const svc = readFileSync(join(__dirname, '../src/finance-hub/finance-hub.service.ts'), 'utf8');
    expect(svc).toContain("app_actor_project_filter(${module}, 'view'");
    expect(svc).toContain("this.projectReach('contract_boq')");
    expect(svc).toContain("this.projectReach('invoices')");
    expect(svc).toContain('ps.project_id <> ALL('); // an excluded project contributes no total
    expect(svc).toContain('if (projs === null) return Prisma.empty;'); // null (System Admin) stays unrestricted, never an empty filter
    expect(svc).not.toContain('rows[0]?.p ?? []');
  });

  it('advances and outstanding totals pass the project door (12312) in 12323, guarded before it lands', () => {
    // Two projects, one excluded: the advances card and the outstanding tile are
    // database doors (0406/0816), so 12323 redefines both with the same guarded
    // project filter the cost/invoices totals use in the service. Before 12312
    // lands the guard keeps the old region rule; after it, an advance of the
    // excluded project contributes no count and no amount to either total.
    const mig = readFileSync(join(__dirname, '../prisma/migrations/12323_pmo_financial_hub/migration.sql'), 'utf8');
    const mirror = readFileSync(join(__dirname, '../../../db/sql/12323_pmo_financial_hub.sql'), 'utf8');
    expect(mirror).toBe(mig); // byte-identical mirrors
    expect(mig).toContain('CREATE OR REPLACE FUNCTION public.finance_hub_advances(');
    expect(mig).toContain('CREATE OR REPLACE FUNCTION public.finance_hub_outstanding()');
    expect(mig).toContain(`to_regprocedure('public.app_actor_project_filter(text,"PermissionAction")')`);
    expect(mig.match(/app_actor_project_filter\('financial_advances', 'view'/g)).toHaveLength(2);
    expect(mig.match(/ps\.project_id <> ALL\(projs\)/g)).toHaveLength(2); // the excluded project is absent from both totals
  });

  it('summary: a caller without a finance module gets null cards; the admin gets real counts under the threshold', async () => {
    const set = await putUiFeatures(admin, { sections: { finance_hub: HUB }, reason: 'Set the hub thresholds' });
    expect(set.status).toBe(200);
    // the database is shared with other suites that also leave advances and invoices: compare with the figures before this test adds its own
    const base = (await admin.api.call('get', '/finance-hub/summary')).body;
    const mk = await makeSite(db, 5);
    const site = (await db.query(`SELECT id, region_id FROM sites WHERE id = $1`, [mk.id])).rows[0] as { id: string; region_id: number };
    const mkRec = (key: string, type: string | null, data: object) =>
      db.query(
        `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, data, created_by, updated_at)
         VALUES (gen_random_uuid(), $1, $2, $3, $4, false, true, 'approved', 2, 2, 1, $5::jsonb, $6, now())`,
        [key, type, site.id, site.region_id, JSON.stringify(data), admin.user.id]);
    await mkRec('financial_advances', 'advance', { advance_state: 'disbursed', disbursed_date: '2026-10-01', disbursed_amount: 100, custodian_user_id: '' });
    await mkRec('financial_advances', 'advance', { advance_state: 'settled', disbursed_date: '2026-10-01', disbursed_amount: 50, custodian_user_id: '' });
    await mkRec('invoices', null, { invoice_state: 'Received', received_date: '2026-11-20', due_date: '2026-11-01', amount: 70 });
    await mkRec('invoices', null, { invoice_state: 'Paid', received_date: '2026-09-01', due_date: '2026-10-01', amount: 30 });

    const mine = await plain.api.call('get', '/finance-hub/summary');
    expect(mine.status).toBe(200);
    expect(mine.body).toEqual({ advances: null, cost: null, invoices: null });

    const full = await admin.api.call('get', '/finance-hub/summary');
    expect(full.status).toBe(200);
    expect(full.body.advances.open_count - base.advances.open_count).toBe(1);
    // 2026-10-01 is more than 45 days before today: the disbursed, unsettled advance warns
    expect(full.body.advances.overdue_count - base.advances.overdue_count).toBe(1);
    expect((full.body.advances.open_amount ?? 0) - (base.advances.open_amount ?? 0)).toBe(100);
    expect(full.body.invoices.open_count - base.invoices.open_count).toBe(1);
    expect(full.body.invoices.by_state.Received - base.invoices.by_state.Received).toBe(1);
    expect(full.body.invoices.overdue_count - base.invoices.overdue_count).toBe(1);
  });

  it('GR-7: the controls are derived and read only, null without the register, and the tolerance and widget are settings', async () => {
    const c = await admin.api.call('get', '/finance-hub/controls');
    expect(c.status).toBe(200);
    expect(c.body.tolerance_pct).toBe(5);
    expect(c.body.grace_days).toBeGreaterThanOrEqual(1);
    expect(c.body.match.flagged).toBeLessThanOrEqual(c.body.match.orders_checked);
    expect(Array.isArray(c.body.duplicates.rows)).toBe(true);
    expect(Array.isArray(c.body.custody.rows)).toBe(true);
  });

  it('GR-7: the payment block is a setting, off by default, boolean only', async () => {
    const cur = await admin.api.call('get', '/settings/ui-features');
    expect(cur.body.sections.finance_hub.block_payment ?? false).toBe(false);
    const tag = { 'If-Match': String(cur.headers.etag) };
    const bad = await admin.api.call('put', '/settings/ui-features', { sections: { finance_hub: { ...cur.body.sections.finance_hub, block_payment: 'yes' } }, reason: 'Bad switch' }, tag);
    expect(bad.status).toBe(422);
    expect(codes(bad)).toContain('/sections/finance_hub/block_payment:invalid');
    const on = await admin.api.call('put', '/settings/ui-features', { sections: { finance_hub: { ...cur.body.sections.finance_hub, block_payment: true } }, reason: 'Block payment on a mismatch' }, tag);
    expect(on.status).toBe(200);
    expect(on.body.sections.finance_hub.block_payment).toBe(true);
    const off = await admin.api.call('put', '/settings/ui-features', { sections: { finance_hub: { ...on.body.sections.finance_hub, block_payment: false } }, reason: 'Back to warn only' }, { 'If-Match': String(on.headers.etag) });
    expect(off.body.sections.finance_hub.block_payment).toBe(false);
  });

  it('outstanding (0816, B4): one row per custodian and site, the amount only where the amounts rule shows it; the setting accepts the widget', async () => {
    const hub = { ...HUB, widgets: { ...HUB.widgets, outstanding: true } };
    const set = await admin.api.call('put', '/settings/ui-features', { sections: { finance_hub: hub }, reason: 'Turn the money tile on' }, { 'If-Match': String((await admin.api.call('get', '/settings/ui-features')).headers.etag) });
    expect(set.status).toBe(200);
    expect(set.body.sections.finance_hub.widgets.outstanding).toBe(true);

    // rows before this test adds its own (the database is shared with other suites)
    const base = (await admin.api.call('get', '/finance-hub/outstanding')).body;
    const mk = await makeSite(db, 6);
    const site = (await db.query(`SELECT id, region_id FROM sites WHERE id = $1`, [mk.id])).rows[0] as { id: string; region_id: number };
    const mkAdv = (data: object) =>
      db.query(
        `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, data, created_by, updated_at)
         VALUES (gen_random_uuid(), 'financial_advances', 'advance', $1, $2, false, true, 'approved', 2, 2, 1, $3::jsonb, $4, now())`,
        [site.id, site.region_id, JSON.stringify(data), admin.user.id]);
    await mkAdv({ advance_state: 'disbursed', disbursed_date: '2026-11-01', disbursed_amount: 700, custodian_user_id: admin.user.id });
    await mkAdv({ advance_state: 'settled', disbursed_date: '2026-11-01', disbursed_amount: 900, custodian_user_id: admin.user.id });

    const mine = await plain.api.call('get', '/finance-hub/outstanding');
    expect(mine.status).toBe(200);
    expect(mine.body).toEqual({ rows: null, currency: 'LYD' });

    const full = await admin.api.call('get', '/finance-hub/outstanding');
    expect(full.status).toBe(200);
    const row = full.body.rows.find((r: { site_id: string; custodian_user_id: string }) => r.site_id === site.id && r.custodian_user_id === admin.user.id);
    const baseRow = base.rows.find((r: { site_id: string; custodian_user_id: string }) => r.site_id === site.id && r.custodian_user_id === admin.user.id);
    expect((row?.open_count ?? 0) - (baseRow?.open_count ?? 0)).toBe(1);
    // the settled advance stays out; the open one counts at its balance (700 disbursed, no expenses or returns)
    expect(row.open_amount).toBe(700);
    expect(row.site_code).toBeTruthy();
  });

  it('FINAL-H4: the materials flow is derived and read only, one row per item, null without the Warehouse register', async () => {
    const c = await admin.api.call('get', '/warehouse/materials-flow');
    expect(c.status).toBe(200);
    expect(c.body.flagged).toBeLessThanOrEqual(c.body.items);
    for (const r of c.body.rows) {
      expect(r.on_hand_site).toBeCloseTo(r.issued - r.returned, 3);
      expect(r.ordered === null || typeof r.ordered === 'number').toBe(true);
      if (r.ordered !== null && r.ordered > 0 && r.received < r.ordered / 1.05) expect(r.flags).toContain('received_short');
    }
    expect((await admin.api.call('post', '/warehouse/materials-flow', {})).status).toBeGreaterThanOrEqual(400);
  });
});
