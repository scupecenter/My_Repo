import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { Actor, plainAdmin } from './wf-helpers';
import { putUiFeatures } from './ui-features-write';

/**
 * Migration 9612 (PMO-12): the contract lifecycle — draft -> award -> active -> amendments -> renewal -> closure.
 * New tables only; the contractor records, sites and finance advances it links to are read, never rebuilt.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;

const iso = (daysFromNow: number) => {
  const d = new Date(Date.now() + daysFromNow * 86400000);
  return d.toISOString().slice(0, 10);
};
const REF = 'CL-TEST-9612-1';
const REF2 = 'CL-TEST-9612-2';

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
});
afterAll(async () => {
  await db.query(`DELETE FROM pmo_contracts WHERE contract_ref IN ('${REF}', '${REF2}')`);
  await db.end();
  await app.close();
});

describe('contract lifecycle (9612)', () => {
  it('creates the lifecycle objects and the two ui.features sections', async () => {
    const tables = await db.query(`SELECT count(*)::int AS n FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name IN ('pmo_contracts', 'pmo_contract_amendments', 'pmo_contract_events')`);
    expect(tables.rows[0].n).toBe(3);
    const en = await db.query(`SELECT count(*)::int AS n FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
      WHERE t.typname = 'pmo_contract_state'`);
    expect(en.rows[0].n).toBe(8);
    const fns = await db.query(`SELECT count(*)::int AS n FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND p.proname IN ('pmo_contract_allowed_transition', 'pmo_contract_transition_check',
        'pmo_contract_touch', 'pmo_contract_renewal_due_default', 'pmo_contract_amendment_apply')`);
    expect(fns.rows[0].n).toBe(5);
    const view = await db.query(`SELECT count(*)::int AS n FROM information_schema.views
      WHERE table_schema = 'public' AND table_name = 'pmo_contract_expiry_alerts'`);
    expect(view.rows[0].n).toBe(1);
    const nav = await db.query(`SELECT 1 FROM nav_item_catalogue WHERE key = 'contract_lifecycle'`);
    expect(nav.rowCount).toBe(1);
    // ui_features_json() needs a signed-in actor: begin the verified session context on this connection first.
    await db.query('BEGIN');
    await beginAs(db, admin.user.id);
    const seed = await db.query(`SELECT ui_features_json() -> 'sections' -> 'contract_lifecycle' AS cl,
      ui_features_json() -> 'sections' -> 'pmo' AS pmo`);
    expect(seed.rows[0].cl).toMatchObject({ enabled: true, expiry_warn_days: 30, renewal_warn_days: 45, critical_days: 14 });
    expect(seed.rows[0].pmo).toMatchObject({ type: 'Controlling' });
    await db.query('COMMIT');
  });

  it('validates the contract_lifecycle and pmo sections: closed, complete, known keys and ranges', async () => {
    const bad = await putUiFeatures(admin, { sections: { contract_lifecycle: { expiry_warn_days: 0, renewal_warn_days: 400, nope: 1 } }, reason: 'Bad lifecycle' });
    expect(bad.status).toBe(422);
    const badType = await putUiFeatures(admin, { sections: { pmo: { type: 'Bossy' } }, reason: 'Bad PMO type' });
    expect(badType.status).toBe(422);
    const ok = await putUiFeatures(admin, { sections: { contract_lifecycle: { enabled: true, expiry_warn_days: 30, renewal_warn_days: 45, critical_days: 14, default_currency: 'LYD', amendment_approval_levels: 2, require_reason: true }, pmo: { type: 'Directive' } }, reason: 'Set lifecycle thresholds' });
    expect(ok.status).toBe(200);
    expect(ok.body.sections.contract_lifecycle).toMatchObject({ expiry_warn_days: 30, amendment_approval_levels: 2 });
    expect(ok.body.sections.pmo).toMatchObject({ type: 'Directive' });
    const back = await putUiFeatures(admin, { sections: { contract_lifecycle: { enabled: true, expiry_warn_days: 30, renewal_warn_days: 45, critical_days: 14, default_currency: 'LYD', amendment_approval_levels: 1, require_reason: true }, pmo: { type: 'Controlling' } }, reason: 'Back to seed' });
    expect(back.status).toBe(200);
  });

  it('runs the lifecycle: draft -> award -> active -> amendment -> renewal -> closure, with the guards', async () => {
    const created = await admin.api.call('post', '/contract-lifecycle', {
      contract_ref: REF, title_en: 'Test tower supply contract', project_label: 'TEST-PROJECT',
      contract_value: 1000, currency: 'LYD', start_date: iso(-10), end_date: iso(20),
    });
    expect(created.status).toBe(201);
    const id = created.body.id as string;
    expect(created.body.state).toBe('draft');
    expect(created.body.renewal_due_date).toBe(iso(20));

    const skip = await admin.api.call('post', `/contract-lifecycle/${id}/transition`, { to_state: 'active', reason: 'Skipping award' });
    expect(skip.status).toBe(422);
    const awarded = await admin.api.call('post', `/contract-lifecycle/${id}/transition`, { to_state: 'awarded', reason: 'Awarded to the bidder' });
    expect(awarded.status).toBe(200);
    expect(awarded.body.state).toBe('awarded');
    const active = await admin.api.call('post', `/contract-lifecycle/${id}/transition`, { to_state: 'active', reason: 'Works start' });
    expect(active.status).toBe(200);
    expect(active.body.events.map((e: { event_type: string }) => e.event_type)).toContain('activated');

    const dupe = await admin.api.call('post', '/contract-lifecycle', { contract_ref: REF, title_en: 'Duplicate ref' });
    expect(dupe.status).toBe(422);

    const amend = await admin.api.call('post', `/contract-lifecycle/${id}/amendments`, {
      amendment_type: 'value', title: 'Extra tower scope', value_delta: 250, new_end_date: iso(50), reason: 'Two more towers',
    });
    expect(amend.status).toBe(201);
    expect(amend.body.amendment_no).toBe(1);
    expect(amend.body.status).toBe('draft');
    const approved = await admin.api.call('post', `/contract-lifecycle/${id}/amendments/${amend.body.id}/approve`, {});
    expect(approved.status).toBe(200);
    const applied = await admin.api.call('post', `/contract-lifecycle/${id}/amendments/${amend.body.id}/apply`, {});
    expect(applied.status).toBe(200);
    expect(applied.body.contract_value).toBe(1250);
    expect(applied.body.end_date).toBe(iso(50));
    expect(applied.body.current_amendment_no).toBe(1);
    const again = await admin.api.call('post', `/contract-lifecycle/${id}/amendments/${amend.body.id}/apply`, {});
    expect(again.status).toBe(422);

    const renewal = await admin.api.call('post', `/contract-lifecycle/${id}/renewal/start`, { reason: 'Term ends soon' });
    expect(renewal.status).toBe(200);
    expect(renewal.body.state).toBe('renewal_pending');
    const done = await admin.api.call('post', `/contract-lifecycle/${id}/renewal/complete`, { new_end_date: iso(400), value_delta: 100, reason: 'Renewed for a year' });
    expect(done.status).toBe(200);
    expect(done.body.state).toBe('active');
    expect(done.body.end_date).toBe(iso(400));
    expect(done.body.contract_value).toBe(1350);
    expect(done.body.current_amendment_no).toBe(2);
    expect(done.body.amendments.find((a: { amendment_type: string }) => a.amendment_type === 'renewal')?.status).toBe('applied');

    const closed = await admin.api.call('post', `/contract-lifecycle/${id}/transition`, { to_state: 'closed', reason: 'Works complete', closure_reason: 'Works complete and handed over' });
    expect(closed.status).toBe(200);
    expect(closed.body.state).toBe('closed');
    expect(closed.body.closed_at).not.toBeNull();
    const reopen = await admin.api.call('post', `/contract-lifecycle/${id}/transition`, { to_state: 'active', reason: 'Reopen' });
    expect(reopen.status).toBe(422);
    const edit = await admin.api.call('put', `/contract-lifecycle/${id}`, { title_en: 'Too late' }, { 'If-Match': String(closed.headers.etag) });
    expect(edit.status).toBe(422);
  });

  it('warns on expiry: a contract ending inside the warn window shows in /contract-lifecycle/expiry', async () => {
    const created = await admin.api.call('post', '/contract-lifecycle', {
      contract_ref: REF2, title_en: 'Expiring test contract', contract_value: 500, start_date: iso(-300), end_date: iso(10),
    });
    expect(created.status).toBe(201);
    await admin.api.call('post', `/contract-lifecycle/${created.body.id}/transition`, { to_state: 'awarded', reason: 'Awarded' });
    await admin.api.call('post', `/contract-lifecycle/${created.body.id}/transition`, { to_state: 'active', reason: 'Active' });
    const exp = await admin.api.call('get', '/contract-lifecycle/expiry');
    expect(exp.status).toBe(200);
    const row = (exp.body.items as { contract_ref: string; level: string; days_to_expiry: number }[]).find((r) => r.contract_ref === REF2);
    expect(row).toBeDefined();
    expect(row!.level).toBe('critical');
    expect(row!.days_to_expiry).toBeGreaterThanOrEqual(9);
    expect(row!.days_to_expiry).toBeLessThanOrEqual(10);
    const sum = await admin.api.call('get', '/contract-lifecycle/summary');
    expect(sum.status).toBe(200);
    expect(sum.body.total).toBe(2);
    expect(sum.body.by_state.active).toBe(1);
    expect(sum.body.by_state.closed).toBe(1);
    expect(sum.body.pmo_type).toBe('Controlling');
  });
});
