import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { externalMayCall } from '../src/auth/external-routes';
import { ExternalGatewayService } from '../src/contractors/external-gateway.service';
import { MailService, type MailMessage } from '../src/mail/mail.service';
import { q } from './calc-helpers';
import { Api, startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { regRow } from './legacy-rows';
import { Actor, actor, makeSite, makeTask, plainAdmin } from './wf-helpers';

/**
 * Contractors/vendors gateway carrier 1 (migration 12708, contract 0.15.12708): off by
 * default; the company is the existing contractors register record; CONTRACTOR_TEAM_LEADER is
 * capped at data_entry level entry with can_hold_matrix_levels=false and no internal team_lead
 * capability, SUPPLIER_VIEWER is read-only, external_assignments is the only isolation source,
 * the route guard is default-deny, invitations are short and HMAC-signed with MFA enforced,
 * assignments open only after work actually started (a live PO/WO alone never opens
 * access) and lock on PO/WO close/suspend/cancel.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let plain: Actor;
const sent: { to: string; m: MailMessage }[] = [];
const REASON = 'Contractor team leader for the assigned site work';
const CFG_OFF = '{"enabled": false, "invite_ttl_hours": 48, "default_assignment_days": 90, "max_assignment_days": 365}';
const PASSWORD = 'Violet-Harbor-Lantern-77';
let seq = 0;
const email = (): string => `ext.${process.pid}.${Date.now().toString(36)}.${seq++}@example.test`;
const uniq = (): string => `${Date.now().toString(36)}-${seq++}`;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  vi.spyOn(app.get(MailService), 'sendToAddress').mockImplementation(async (to: string, m: MailMessage) => {
    sent.push({ to, m });
    return null;
  });
  admin = await plainAdmin(app, db);
  plain = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
});
afterAll(async () => {
  await db.query(`UPDATE settings SET value = '${CFG_OFF}'::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'security.external_gateway'`);
  await db.end();
  await app.close();
});

const etag = (res: { headers: Record<string, unknown> }): string => String(res.headers.etag);
const readCfg = (who: Actor) => who.api.call('get', '/settings/external-gateway');
const putCfg = (who: Actor, body: unknown, tag?: string) =>
  who.api.call('put', '/settings/external-gateway', body, tag === undefined ? {} : { 'If-Match': tag });
const enable = async () => {
  await admin.api.stepUp(admin.user.password);
  const cur = await readCfg(admin);
  if (cur.body.enabled === true && cur.body.invite_ttl_hours === 48 && cur.body.default_assignment_days === 90 && cur.body.max_assignment_days === 365) return;
  const r = await putCfg(admin, { enabled: true, invite_ttl_hours: 48, default_assignment_days: 90, max_assignment_days: 365, reason: REASON }, etag(cur));
  expect(r.status, JSON.stringify(r.body)).toBe(200);
};
const disable = async () => {
  const r = await putCfg(admin, { enabled: false, invite_ttl_hours: 48, default_assignment_days: 90, max_assignment_days: 365, reason: REASON }, etag(await readCfg(admin)));
  expect([200, 409]).toContain(r.status);
};
const party = async (name = `Gateway Co ${uniq()}`): Promise<string> =>
  (await db.query(`INSERT INTO external_parties (name, type, is_active) VALUES ($1, 'cw_contractor', true) RETURNING id`, [name])).rows[0].id as string;
const signedTokenOf = (to: string): string => {
  const m = [...sent].reverse().find((x) => x.to === to);
  const t = /\/external-invite\/([A-Za-z0-9_.-]+)/.exec(m?.m.text ?? '')?.[1];
  if (!t) throw new Error('no external invitation mail for ' + to);
  return t;
};
const invite = (partyId: string, kind: 'contractor' | 'supplier', to = email()) =>
  admin.api.call('post', '/external-gateway/invitations', { email: to, display_name: 'External Person', party_id: partyId, kind, reason: REASON });

/** Accept the signed invitation, enrol MFA with an admin-issued code, and sign in with MFA. */
async function acceptedUser(partyId: string, kind: 'contractor' | 'supplier'): Promise<{ id: string; email: string; api: Api }> {
  const to = email();
  const inv = await invite(partyId, kind, to);
  expect(inv.status, JSON.stringify(inv.body)).toBe(201);
  const pub = new Api(app);
  const acc = await pub.call('post', '/external-gateway/invitations/accept', { token: signedTokenOf(to), password: PASSWORD });
  expect(acc.status, JSON.stringify(acc.body)).toBe(201);
  expect(acc.body.two_factor_enrolment_pending).toBe(true);
  const id = (await q<{ id: string }>(db, `SELECT id FROM users WHERE email = $1`, [to]))[0]!.id;
  const codeRes = await admin.api.call('post', `/users/${id}/two-factor/enrol-code`, { reason: REASON });
  expect(codeRes.status).toBe(200);
  const api = new Api(app);
  const login = await api.login(to, PASSWORD);
  expect(login.body).toMatchObject({ authenticated: false, next: 'enrol' });
  const start = await api.pendingCall('/auth/local/2fa/enrol/start', { enrol_code: codeRes.body.enrol_code });
  expect(start.status).toBe(200);
  const { base32Decode, hotp, stepOf } = await import('../src/common/totp');
  const confirm = await api.pendingCall('/auth/local/2fa/enrol/confirm', {
    code: hotp(base32Decode(start.body.secret as string), stepOf(Date.now())),
    enrol_code: codeRes.body.enrol_code,
  });
  expect(confirm.status).toBe(200);
  api.adopt(confirm, confirm.body.session);
  return { id, email: to, api };
}

describe('the setting', () => {
  it('is off by default; only a System Admin reads or changes it; MFA is always required', async () => {
    const s = (await q<{ value: unknown }>(db, `SELECT value FROM settings WHERE key = 'security.external_gateway'`))[0]?.value;
    expect(s).toEqual(JSON.parse(CFG_OFF));
    expect((await readCfg(plain)).status).toBe(403);
    const r = await readCfg(admin);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ enabled: false, invite_ttl_hours: 48, require_mfa: true, can_edit: true });
    expect((await putCfg(plain, { enabled: true, invite_ttl_hours: 48, default_assignment_days: 90, max_assignment_days: 365, reason: REASON }, etag(r))).status).toBe(403);
    expect((await putCfg(admin, { enabled: true, invite_ttl_hours: 720, default_assignment_days: 90, max_assignment_days: 365, reason: REASON }, etag(r))).status).toBe(422);
  });

  it('refuses an invitation while off and creates no invitation', async () => {
    await disable();
    const to = email();
    const r = await invite(await party(), 'contractor', to);
    expect(r.status).toBe(409);
    expect(await q(db, `SELECT 1 FROM user_invitations WHERE email = $1`, [to])).toHaveLength(0);
  });
});

describe('identity, roles and the signed invitation', () => {
  it('binds the user to the contractors-register company with the capped role and enforced MFA', async () => {
    await enable();
    const p = await party();
    const u = await acceptedUser(p, 'contractor');
    const ident = (await q<{ party_id: string; kind: string; role_code: string; status: string; mfa_required: boolean }>(
      db, `SELECT party_id, kind, role_code, status, mfa_required FROM external_identities WHERE user_id = $1`, [u.id]))[0]!;
    expect(ident).toMatchObject({ party_id: p, kind: 'contractor', role_code: 'CONTRACTOR_TEAM_LEADER', status: 'active', mfa_required: true });
    const rows = await q<{ code: string; level: string; all_regions: boolean; all_modules: boolean; profile: string; can_hold: boolean; caps: string[] }>(db,
      `SELECT r.code, a.permission_level AS level, a.all_regions, a.all_modules, p.code AS profile,
              r.can_hold_matrix_levels AS can_hold, r.capabilities AS caps
         FROM user_role_assignments a JOIN roles r ON r.id = a.role_id
         JOIN user_role_assignment_profiles ap ON ap.assignment_id = a.id
         JOIN permission_profiles p ON p.id = ap.profile_id WHERE a.user_id = $1`, [u.id]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ code: 'CONTRACTOR_TEAM_LEADER', level: 'entry', all_regions: false, all_modules: false, profile: 'data_entry', can_hold: false, caps: [] });
    const totp = (await q<{ required: boolean; enforced: boolean }>(db, `SELECT required, enforced FROM user_totp WHERE user_id = $1`, [u.id]))[0]!;
    expect(totp).toMatchObject({ required: true, enforced: true });
    expect((await u.api.call('get', '/external-gateway/me/tasks')).status).toBe(200);
  });

  it('refuses a forged, tampered or reused signed link with the same 404', async () => {
    const p = await party();
    const to = email();
    expect((await invite(p, 'supplier', to)).status).toBe(201);
    const signed = signedTokenOf(to);
    const pub = new Api(app);
    const tampered = signed.slice(0, -10) + (signed.at(-10) === 'A' ? 'B' : 'A') + signed.slice(-9); // flip inside the signature: the last base64url chars carry padding bits, so 'AA' can decode identically
    expect((await pub.call('post', '/external-gateway/invitations/accept', { token: tampered, password: PASSWORD })).status).toBe(404);
    const acc2 = await pub.call('post', '/external-gateway/invitations/accept', { token: signed, password: PASSWORD });
    expect(acc2.status, JSON.stringify(acc2.body)).toBe(201);
    expect((await pub.call('post', '/external-gateway/invitations/accept', { token: signed, password: PASSWORD })).status).toBe(404);
  });
});

describe('isolation: external_assignments is the only source', () => {
  it('opens after work actually started, hides other companies, locks on PO/WO close', async () => {
    await enable();
    const mine = await party();
    const other = await party();
    const u = await acceptedUser(mine, 'contractor');
    const site = await makeSite(db, 5);
    const taskId = await makeTask(db, site, 'A1', 'open');
    await db.query(`UPDATE task_instances SET external_party_id = $1 WHERE id = $2`, [mine, taskId]);
    // The PO/WO is the approved procurement register record (3991 retired the typed
    // projection); procurement_record_id is its entity_id.
    const orderId = (await regRow(db, 'procurement', site.id, site.region,
      { scope: 'CW', delivery: 'Outsourced', po_wo_no: `PO-${uniq()}`, party_id: mine, order_status: 'In Progress' })).entity_id;

    // A task/order of another company can never be assigned to this identity.
    const foreignTask = await makeTask(db, site, 'A2', 'open');
    await db.query(`UPDATE task_instances SET external_party_id = $1, actual_start = CURRENT_DATE WHERE id = $2`, [other, foreignTask]);
    expect((await admin.api.call('post', '/external-gateway/assignments',
      { user_id: u.id, task_id: foreignTask, reason: REASON })).status).toBe(422);

    // Assigned but work has not actually started: pending and invisible.
    const made = await admin.api.call('post', '/external-gateway/assignments',
      { user_id: u.id, task_id: taskId, procurement_record_id: orderId, reason: REASON });
    expect(made.status).toBe(201);
    expect(made.body.state).toBe('pending');
    expect((await u.api.call('get', '/external-gateway/me/tasks')).body.items).toHaveLength(0);
    expect((await u.api.call('get', `/external-gateway/me/tasks/${taskId}`)).status).toBe(404);
    expect((await u.api.call('post', `/external-gateway/me/tasks/${taskId}/submit`, { note: 'Started the work' })).status).toBe(404);

    // Work actually starts: the assignment opens by itself.
    await db.query(`UPDATE task_instances SET actual_start = CURRENT_DATE WHERE id = $1`, [taskId]);
    const list = await u.api.call('get', '/external-gateway/me/tasks');
    expect(list.body.items).toHaveLength(1);
    expect(list.body.items[0]).toMatchObject({ task_id: taskId, state: 'open' });
    expect((await u.api.call('get', `/external-gateway/me/tasks/${foreignTask}`)).status).toBe(404);
    const sub = await u.api.call('post', `/external-gateway/me/tasks/${taskId}/submit`, { note: 'Foundation poured', progress_percent: 40 });
    expect(sub.status).toBe(201);

    // The PO/WO closes: the assignment locks by itself and the task disappears.
    await db.query(`UPDATE register_records SET data = data || '{"order_status":"Closed"}'::jsonb
                     WHERE register_key = 'procurement' AND entity_id = $1`, [orderId]);
    expect((await u.api.call('get', '/external-gateway/me/tasks')).body.items).toHaveLength(0);
    expect((await u.api.call('get', `/external-gateway/me/tasks/${taskId}`)).status).toBe(404);
    const row = (await q<{ state: string; lock_reason: string }>(db,
      `SELECT state, lock_reason FROM external_assignments WHERE id = $1`, [made.body.id]))[0]!;
    expect(row.state).toBe('locked');
    expect(row.lock_reason).toContain('order_closed_suspended_or_cancelled');
  });

  it('a live PO/WO alone never opens access: a task must actually start first', async () => {
    await enable();
    const mine = await party();
    const other = await party();
    const u = await acceptedUser(mine, 'contractor');
    const site = await makeSite(db, 5);
    const orderId = (await regRow(db, 'procurement', site.id, site.region,
      { scope: 'CW', delivery: 'Outsourced', po_wo_no: `WO-${uniq()}`, party_id: mine, order_status: 'In Progress' })).entity_id;

    // Order-only assignment on a live PO/WO, no task at all: pending, invisible, no access.
    const made = await admin.api.call('post', '/external-gateway/assignments',
      { user_id: u.id, procurement_record_id: orderId, reason: REASON });
    expect(made.status).toBe(201);
    expect(made.body).toMatchObject({ state: 'pending', work_started: false, task_id: null });
    expect((await u.api.call('get', '/external-gateway/me/tasks')).body.items).toHaveLength(0);

    // A started task of another company on the same site does not open it (isolation).
    const foreign = await makeTask(db, site, 'B1', 'open');
    await db.query(`UPDATE task_instances SET external_party_id = $1, actual_start = CURRENT_DATE WHERE id = $2`, [other, foreign]);
    expect((await u.api.call('get', '/external-gateway/me/tasks')).body.items).toHaveLength(0);

    // A started task of the same company on a different site does not open it either.
    const elsewhere = await makeSite(db, 5);
    const far = await makeTask(db, elsewhere, 'B2', 'open');
    await db.query(`UPDATE task_instances SET external_party_id = $1, actual_start = CURRENT_DATE WHERE id = $2`, [mine, far]);
    expect((await u.api.call('get', '/external-gateway/me/tasks')).body.items).toHaveLength(0);

    // The company's own task on the order site exists but has not actually started: still shut.
    const taskId = await makeTask(db, site, 'B3', 'open');
    await db.query(`UPDATE task_instances SET external_party_id = $1 WHERE id = $2`, [mine, taskId]);
    expect((await u.api.call('get', '/external-gateway/me/tasks')).body.items).toHaveLength(0);
    const pending = (await q<{ state: string }>(db, `SELECT state FROM external_assignments WHERE id = $1`, [made.body.id]))[0]!;
    expect(pending.state).toBe('pending');

    // Work actually starts on that task: the order assignment opens by itself.
    await db.query(`UPDATE task_instances SET actual_start = CURRENT_DATE WHERE id = $1`, [taskId]);
    const opened = (await q<{ state: string }>(db, `SELECT state FROM external_assignments WHERE id = $1`, [made.body.id]))[0]!;
    expect(opened.state).toBe('open');
    const list = await u.api.call('get', '/external-gateway/me/tasks');
    expect(list.body.items).toHaveLength(1);
    expect(list.body.items[0]).toMatchObject({ procurement_record_id: orderId, state: 'open' });

    // The actual start is withdrawn: access closes back to pending at once, nothing stays open.
    await db.query(`UPDATE task_instances SET actual_start = NULL WHERE id = $1`, [taskId]);
    const repended = (await q<{ state: string }>(db, `SELECT state FROM external_assignments WHERE id = $1`, [made.body.id]))[0]!;
    expect(repended.state).toBe('pending');
    expect((await u.api.call('get', '/external-gateway/me/tasks')).body.items).toHaveLength(0);

    // Work starts again, then the PO/WO is suspended: locked, and a revived order plus a
    // started task never reopen a locked assignment.
    await db.query(`UPDATE task_instances SET actual_start = CURRENT_DATE WHERE id = $1`, [taskId]);
    expect((await u.api.call('get', '/external-gateway/me/tasks')).body.items).toHaveLength(1);
    await db.query(`UPDATE register_records SET data = data || '{"order_status":"Suspended"}'::jsonb
                     WHERE register_key = 'procurement' AND entity_id = $1`, [orderId]);
    expect((await u.api.call('get', '/external-gateway/me/tasks')).body.items).toHaveLength(0);
    await db.query(`UPDATE register_records SET data = data || '{"order_status":"In Progress"}'::jsonb
                     WHERE register_key = 'procurement' AND entity_id = $1`, [orderId]);
    expect((await u.api.call('get', '/external-gateway/me/tasks')).body.items).toHaveLength(0);
    const locked = (await q<{ state: string; lock_reason: string }>(db,
      `SELECT state, lock_reason FROM external_assignments WHERE id = $1`, [made.body.id]))[0]!;
    expect(locked.state).toBe('locked');
    expect(locked.lock_reason).toContain('order_closed_suspended_or_cancelled');
  });

  it('same company but no assignment: a started task/order of the company stays invisible', async () => {
    await enable();
    const mine = await party();
    const u = await acceptedUser(mine, 'contractor');
    const site = await makeSite(db, 5);
    const taskId = await makeTask(db, site, 'C1', 'open');
    await db.query(`UPDATE task_instances SET external_party_id = $1, actual_start = CURRENT_DATE WHERE id = $2`, [mine, taskId]);
    await regRow(db, 'procurement', site.id, site.region,
      { scope: 'CW', delivery: 'Outsourced', po_wo_no: `PO-${uniq()}`, party_id: mine, order_status: 'In Progress' });
    // Company membership and started work alone grant nothing: no external_assignments
    // row names this user, so the task is invisible and submit is refused.
    expect((await u.api.call('get', '/external-gateway/me/tasks')).body.items).toHaveLength(0);
    expect((await u.api.call('get', `/external-gateway/me/tasks/${taskId}`)).status).toBe(404);
    expect((await u.api.call('post', `/external-gateway/me/tasks/${taskId}/submit`, { note: 'No assignment' })).status).toBe(404);
  });

  it('a supplier viewer reads only: no submit, no internal route at all', async () => {
    const p = await party();
    const u = await acceptedUser(p, 'supplier');
    const site = await makeSite(db, 5);
    const taskId = await makeTask(db, site, 'A1', 'open');
    await db.query(`UPDATE task_instances SET external_party_id = $1, actual_start = CURRENT_DATE WHERE id = $2`, [p, taskId]);
    expect((await admin.api.call('post', '/external-gateway/assignments', { user_id: u.id, task_id: taskId, reason: REASON })).status).toBe(201);
    expect((await u.api.call('get', `/external-gateway/me/tasks/${taskId}`)).status).toBe(200);
    expect((await u.api.call('post', `/external-gateway/me/tasks/${taskId}/submit`, { note: 'Supplier note' })).status).toBe(403);
    for (const path of ['/sites', '/users', '/dashboard', '/reports/library', '/messages/threads', '/notifications', '/search?q=x', '/exports/master', '/settings/external-gateway', '/external-gateway/identities']) {
      const r = await u.api.call('get', path);
      expect(r.status, path).toBe(403);
      expect(r.body.code, path).toBe('external_forbidden');
    }
  });

  it('suspending revokes the session at once; the database guards keep the identity external', async () => {
    const p = await party();
    const u = await acceptedUser(p, 'contractor');
    expect((await u.api.call('get', '/external-gateway/me/tasks')).status).toBe(200);
    expect((await admin.api.call('post', `/external-gateway/identities/${u.id}/status`, { status: 'suspended', reason: REASON })).status).toBe(200);
    expect((await u.api.call('get', '/external-gateway/me/tasks')).status).toBe(401);

    const fails = async (sql: string, params: unknown[] = []): Promise<string> => {
      await db.query('BEGIN');
      try {
        await db.query(sql, params);
        await db.query('SET CONSTRAINTS ALL IMMEDIATE');
        await db.query('ROLLBACK');
        return '';
      } catch (e) {
        await db.query('ROLLBACK');
        return (e as Error).message;
      }
    };
    const pm = (await q<{ id: string }>(db, `SELECT id FROM roles WHERE code = 'PM'`))[0]!.id;
    expect(await fails(`INSERT INTO user_role_assignments (user_id, role_id, permission_level) VALUES ($1, $2, 'approve')`, [u.id, pm]))
      .toMatch(/only their external role/);
    expect(await fails(`UPDATE roles SET can_hold_matrix_levels = true WHERE code = 'CONTRACTOR_TEAM_LEADER'`))
      .toMatch(/never holds matrix levels/);
    expect(await fails(`UPDATE roles SET capabilities = ARRAY['team_lead'] WHERE code = 'SUPPLIER_VIEWER'`))
      .toMatch(/never holds matrix levels/);
    expect(await fails(`UPDATE user_totp SET required = false, enforced = false WHERE user_id = $1`, [u.id]))
      .toMatch(/MFA stays required/);
    await db.query('SET ROLE sham_app');
    try {
      await expect(db.query(`UPDATE external_assignments SET state = 'open'`)).rejects.toThrow(/permission denied/);
      await expect(db.query(`SELECT * FROM external_identities`)).rejects.toThrow(/permission denied/);
    } finally {
      await db.query('RESET ROLE');
    }
  });
});

describe('the route list and the signed token', () => {
  const task = '/external-gateway/me/tasks/123e4567-e89b-12d3-a456-426614174000';
  it('default-deny: only the gateway and own-account routes pass', () => {
    expect(externalMayCall('GET', '/external-gateway/me/tasks', 'SUPPLIER_VIEWER')).toBe(true);
    expect(externalMayCall('GET', task, 'SUPPLIER_VIEWER')).toBe(true);
    expect(externalMayCall('POST', `${task}/submit`, 'CONTRACTOR_TEAM_LEADER')).toBe(true);
    expect(externalMayCall('POST', `${task}/submit`, 'SUPPLIER_VIEWER')).toBe(false);
    expect(externalMayCall('POST', '/auth/logout', 'SUPPLIER_VIEWER')).toBe(true);
    for (const p of ['/ai/ask', '/ask', '/messages/threads', '/connect', '/search', '/exports/master',
      '/sites', '/registers/contractors', '/dashboard', '/reports', '/users', '/settings/external-gateway',
      '/external-gateway/identities', '/external-gateway/assignments', '/notifications', '/me/announcements']) {
      expect(externalMayCall('GET', p, 'CONTRACTOR_TEAM_LEADER'), p).toBe(false);
      expect(externalMayCall('POST', p, 'CONTRACTOR_TEAM_LEADER'), p).toBe(false);
    }
    expect(externalMayCall('GET', '/external-gateway/me/tasksx', 'CONTRACTOR_TEAM_LEADER')).toBe(false);
    expect(externalMayCall('DELETE', task, 'CONTRACTOR_TEAM_LEADER')).toBe(false);
  });

  it('signs, verifies, and refuses tampering and expiry', () => {
    const svc = app.get(ExternalGatewayService);
    const id = '123e4567-e89b-12d3-a456-426614174000';
    const token = 'A'.repeat(43);
    const signed = svc.signInvite(id, new Date(Date.now() + 3_600_000), token);
    expect(svc.verifyInvite(signed)).toEqual({ id, token });
    expect(svc.verifyInvite(signed.slice(0, -10) + (signed.at(-10) === 'A' ? 'B' : 'A') + signed.slice(-9))).toBeNull();
    expect(svc.verifyInvite(signed, Date.now() + 7_200_000)).toBeNull();
    expect(svc.verifyInvite(token)).toBeNull();
  });
});
