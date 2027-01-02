import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggedIn, makeAdmin, startApp, superDb } from './helpers';
import { actor } from './wf-helpers';

/** K-5 (REP2-F1): the M365 gap report (migration 10601) — live detection, the status workflow, the settings. */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await app.close();
  await db.end();
});

describe('M365 gap report', () => {
  it('lists the seeded gaps with live detection; a reader without the reports view is refused', async () => {
    const viewer = await actor(app, db, { grants: [['reports', 'view']] });
    const r = await viewer.api.call('get', '/reports/m365-gap');
    expect(r.status).toBe(200);
    expect(r.body.summary.total).toBe(7);
    expect(r.body.summary.detected).toBe(5);
    expect(r.body.summary.open).toBe(6);
    expect(r.body.summary.resolved).toBe(1);
    expect(r.body.sso.enabled).toBe(false);
    const byKey = new Map<string, { detected: boolean; status: string; carrier_ref: string }>(r.body.items.map((g: { key: string }) => [g.key, g]));
    expect(byKey.get('entra_registration')?.detected).toBe(true);
    expect(byKey.get('review_cadence_unset')?.detected).toBe(false);
    expect(byKey.get('scim_not_configured')?.detected).toBe(true);
    // The SSO carrier is merged on main (migrations 9632-9634): its row is resolved, not an open gap.
    expect(byKey.get('sso_carrier_unmerged')?.status).toBe('resolved');
    expect(byKey.get('sso_carrier_unmerged')?.detected).toBe(false);
    expect(byKey.get('sso_carrier_unmerged')?.carrier_ref).toContain('9632-9634');
    // The test account sign-in itself has still not been run: that gap stays open.
    expect(byKey.get('no_test_signin')?.status).toBe('open');
    expect(byKey.get('no_test_signin')?.detected).toBe(true);
    expect(byKey.get('no_test_signin')?.carrier_ref).not.toContain('open #853');

    const plain = await actor(app, db, { grants: [['sites', 'view']] });
    const denied = await plain.api.call('get', '/reports/m365-gap');
    expect(denied.status).toBe(403);
  });

  it('moves a gap through the status workflow (reason, step-up, audited); reopening notifies the other System Admin', async () => {
    const adminA = await makeAdmin(db);
    const adminB = await makeAdmin(db);
    const api = await loggedIn(app, adminA);
    const noStep = await api.call('patch', '/reports/m365-gap/no_test_signin', { status: 'investigating', note: 'trying now', version: 0, reason: 'checking the sign-in' });
    expect(noStep.status).toBe(401);
    expect(noStep.body.code).toBe('step_up_required');
    expect((await api.stepUp(adminA.password)).status).toBe(200);

    const rep = await api.call('get', '/reports/m365-gap');
    expect(rep.status).toBe(200);
    const moved = await api.call('patch', '/reports/m365-gap/no_test_signin', { status: 'investigating', note: 'trying the sign-in now', version: rep.body.version, reason: 'checking the sign-in' });
    expect(moved.status).toBe(200);
    expect(moved.body.items.find((g: { key: string }) => g.key === 'no_test_signin').status).toBe('investigating');
    const audit = await db.query("SELECT count(*)::int AS n FROM audit_log WHERE action = 'm365_gap_item_update' AND entity_id = 'no_test_signin'");
    expect(audit.rows[0].n).toBeGreaterThanOrEqual(1);

    const stale = await api.call('patch', '/reports/m365-gap/no_test_signin', { status: 'resolved', note: 'done', version: 99, reason: 'stale version here' });
    expect(stale.status).toBe(409);

    const resolved = await api.call('patch', '/reports/m365-gap/no_test_signin', { status: 'resolved', note: 'sign-in works', version: rep.body.version, reason: 'sign-in verified' });
    expect(resolved.status).toBe(200);
    const reopened = await api.call('patch', '/reports/m365-gap/no_test_signin', { status: 'open', note: 'it broke again', version: rep.body.version, reason: 'sign-in broke again' });
    expect(reopened.status).toBe(200);
    const notes = await db.query("SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND link = '/reports/m365-gap' AND title LIKE 'M365 gap reopened%'", [adminB.id]);
    expect(notes.rows[0].n).toBeGreaterThanOrEqual(1);
    const own = await db.query("SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND link = '/reports/m365-gap' AND title LIKE 'M365 gap reopened%'", [adminA.id]);
    expect(own.rows[0].n).toBe(0);
  });

  it('serves the report settings; a bad cadence and a stale version are refused', async () => {
    const admin = await makeAdmin(db);
    const api = await loggedIn(app, admin);
    expect((await api.stepUp(admin.password)).status).toBe(200);
    const s = await api.call('get', '/settings/m365-gap-report');
    expect(s.status).toBe(200);
    expect(s.body.review_cadence_days).toBe(30);
    expect(s.body.notify_on_new_gap).toBe(true);

    const bad = await api.call('put', '/settings/m365-gap-report', { enabled: true, review_cadence_days: 0, notify_on_new_gap: true, reason: 'bad cadence' }, { 'If-Match': String(s.headers['etag']) });
    expect(bad.status).toBe(422);
    const stale = await api.call('put', '/settings/m365-gap-report', { enabled: true, review_cadence_days: 90, notify_on_new_gap: true, reason: 'stale version' }, { 'If-Match': '99' });
    expect(stale.status).toBe(409);
    const ok = await api.call('put', '/settings/m365-gap-report', { enabled: true, review_cadence_days: 90, notify_on_new_gap: true, reason: 'quarterly review' }, { 'If-Match': String(s.headers['etag']) });
    expect(ok.status).toBe(200);
    expect(ok.body.review_cadence_days).toBe(90);
    expect(ok.body.version).toBe(s.body.version + 1);
  });
});
