import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { MailService, type MailMessage } from '../src/mail/mail.service';
import { q } from './calc-helpers';
import { Api, startApp, superDb } from './helpers';
import { Actor, makeSite, makeTask, plainAdmin } from './wf-helpers';

/**
 * Contractors/vendors portal isolation (carrier 2, migration 12730, applying
 * the carrier 1 gate of 12708): company membership alone shows nothing. A
 * same-company user with no live external_assignments row, and an assigned
 * user before work has actually started on the task/PO/WO, see no portal
 * task, document, date proposal or related record of the company; the
 * assigned user sees the started task only after the actual start, and
 * loses it again when the actual start is withdrawn or the PO/WO is
 * suspended. The portal tables stay closed to the app role (forced RLS,
 * definer doors only, self policies as defence in depth).
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
const sent: { to: string; m: MailMessage }[] = [];
const REASON = 'Contractor team leader for the assigned site work';
const GATEWAY_OFF = '{"enabled": false, "invite_ttl_hours": 48, "default_assignment_days": 90, "max_assignment_days": 365}';
const PORTAL_OFF = '{"enabled": false, "tasks_enabled": false, "date_proposals_enabled": false, "documents_enabled": false, "related_enabled": false, "offline_enabled": false, "signed_links_enabled": false, "notify_enabled": false, "require_gps_for_photos": false, "ipc_enabled": false, "rfi_enabled": false, "submittal_enabled": false, "signed_link_ttl_minutes": 15, "max_tasks": 500}';
const PASSWORD = 'Violet-Harbor-Lantern-77';
let seq = 0;
const email = (): string => `portal.${process.pid}.${Date.now().toString(36)}.${seq++}@example.test`;
const uniq = (): string => `${Date.now().toString(36)}-${seq++}`;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  vi.spyOn(app.get(MailService), 'sendToAddress').mockImplementation(async (to: string, m: MailMessage) => {
    sent.push({ to, m });
    return null;
  });
  admin = await plainAdmin(app, db);
});
afterAll(async () => {
  await db.query(`UPDATE settings SET value = '${PORTAL_OFF}'::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'contractors_portal'`);
  await db.query(`UPDATE settings SET value = '${GATEWAY_OFF}'::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'security.external_gateway'`);
  await db.end();
  await app.close();
});

const etag = (res: { headers: Record<string, unknown> }): string => String(res.headers.etag);
const enableGateway = async () => {
  await admin.api.stepUp(admin.user.password);
  const read = await admin.api.call('get', '/settings/external-gateway');
  if (read.body.enabled === true && read.body.invite_ttl_hours === 48 && read.body.default_assignment_days === 90 && read.body.max_assignment_days === 365) return;
  const r = await admin.api.call('put', '/settings/external-gateway',
    { enabled: true, invite_ttl_hours: 48, default_assignment_days: 90, max_assignment_days: 365, reason: REASON },
    { 'If-Match': etag(read) });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
};
const enablePortal = async () => {
  await db.query(
    `UPDATE settings SET value = value || '{"enabled": true, "tasks_enabled": true, "date_proposals_enabled": true, "documents_enabled": true, "related_enabled": true, "offline_enabled": true, "signed_links_enabled": true}'::jsonb, updated_at = now()
      WHERE key = 'contractors_portal'`);
};
const party = async (): Promise<string> =>
  (await db.query(`INSERT INTO external_parties (name, type, is_active) VALUES ($1, 'cw_contractor', true) RETURNING id`,
    [`Portal Co ${uniq()}`])).rows[0].id as string;
const signedTokenOf = (to: string): string => {
  const m = [...sent].reverse().find((x) => x.to === to);
  const t = /\/external-invite\/([A-Za-z0-9_.-]+)/.exec(m?.m.text ?? '')?.[1];
  if (!t) throw new Error('no external invitation mail for ' + to);
  return t;
};

/** Accept the signed invitation, enrol MFA with an admin-issued code, and sign in with MFA. */
async function acceptedUser(partyId: string): Promise<{ id: string; api: Api }> {
  const to = email();
  const inv = await admin.api.call('post', '/external-gateway/invitations',
    { email: to, display_name: 'External Person', party_id: partyId, kind: 'contractor', reason: REASON });
  expect(inv.status, JSON.stringify(inv.body)).toBe(201);
  const pub = new Api(app);
  const acc = await pub.call('post', '/external-gateway/invitations/accept', { token: signedTokenOf(to), password: PASSWORD });
  expect(acc.status).toBe(201);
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
  return { id, api };
}

/** A live PO/WO order: the approved current procurement register record (3991
 * retired the typed table); its entity_id is the procurement_record_id. */
const makeOrder = async (site: { id: string; region: number }, partyId: string, poNo: string): Promise<string> =>
  (await db.query(
    `INSERT INTO register_records (entity_id, register_key, site_id, region_id, external_party_id, state, is_current, data)
     VALUES (gen_random_uuid(), 'procurement', $1, $2, $3, 'approved', true,
             jsonb_build_object('scope', 'CW', 'delivery', 'Outsourced', 'po_wo_no', $4::text, 'order_status', 'In Progress'))
     RETURNING entity_id`,
    [site.id, site.region, partyId, poNo])).rows[0].entity_id as string;
const setOrderStatus = async (orderId: string, status: string): Promise<void> => {
  await db.query(
    `UPDATE register_records SET data = data || jsonb_build_object('order_status', $2::text)
      WHERE register_key = 'procurement' AND entity_id = $1 AND is_current`, [orderId, status]);
};
const portalTaskIds = async (api: Api): Promise<string[]> => {
  const r = await api.call('get', '/portal/tasks');
  expect(r.status).toBe(200);
  return (r.body.items as { id: string }[]).map((x) => x.id);
};
const relatedIds = async (api: Api): Promise<string[]> => {
  const r = await api.call('get', '/portal/related');
  expect(r.status).toBe(200);
  return (r.body.items as { id: string }[]).map((x) => x.id);
};

describe('portal isolation: company + live assignment + work actually started', () => {
  it('a same-company user with no assignment, and an assigned user before the actual start, see nothing', async () => {
    await enableGateway();
    await enablePortal();
    const mine = await party();
    const assigned = await acceptedUser(mine);
    const unassigned = await acceptedUser(mine);
    const site = await makeSite(db, 5);
    const taskId = await makeTask(db, site, 'A1', 'open');
    const unstartedId = await makeTask(db, site, 'A2', 'open');
    await db.query(`UPDATE task_instances SET external_party_id = $1 WHERE id = ANY($2::uuid[])`, [mine, [taskId, unstartedId]]);
    const orderId = await makeOrder(site, mine, `WO-${uniq()}`);

    // No assignment at all: the company's tasks exist, neither user sees any.
    expect(await portalTaskIds(assigned.api)).toEqual([]);
    expect(await portalTaskIds(unassigned.api)).toEqual([]);
    expect((await unassigned.api.call('get', `/portal/tasks/${taskId}/documents`)).status).toBe(404);
    expect((await unassigned.api.call('post', `/portal/tasks/${taskId}/date-proposals`,
      { actual_start: '2026-12-25' })).status).toBe(404);
    expect(await relatedIds(unassigned.api)).not.toContain(taskId);
    expect(await relatedIds(unassigned.api)).not.toContain(orderId);
    const flush = await unassigned.api.call('post', '/portal/offline/flush-check',
      { actions: [{ id: 'a1', kind: 'portal_date_proposal', po_ref: orderId }] });
    expect(flush.body.results[0]).toMatchObject({ allowed: false, reason: 'no_active_assignment' });

    // A live PO/WO assignment alone, before any task actually started:
    // pending, and the portal stays shut for the assigned user too.
    const made = await admin.api.call('post', '/external-gateway/assignments',
      { user_id: assigned.id, procurement_record_id: orderId, reason: REASON });
    expect(made.status).toBe(201);
    expect(made.body).toMatchObject({ state: 'pending', work_started: false });
    expect(await portalTaskIds(assigned.api)).toEqual([]);
    expect((await assigned.api.call('get', `/portal/tasks/${taskId}/documents`)).status).toBe(404);
    expect((await assigned.api.call('post', `/portal/tasks/${taskId}/date-proposals`,
      { actual_start: '2026-12-25' })).status).toBe(404);
    expect(await relatedIds(assigned.api)).not.toContain(taskId);
    expect(await relatedIds(assigned.api)).not.toContain(orderId);

    // Work actually starts on one company task on the order site: only that
    // started task opens for the assigned user; the unstarted company task
    // and the same-company user with no assignment stay shut out.
    await db.query(`UPDATE task_instances SET actual_start = CURRENT_DATE WHERE id = $1`, [taskId]);
    expect(await portalTaskIds(assigned.api)).toEqual([taskId]);
    expect((await assigned.api.call('get', `/portal/tasks/${taskId}/documents`)).status).toBe(200);
    expect((await assigned.api.call('get', `/portal/tasks/${unstartedId}/documents`)).status).toBe(404);
    expect(await portalTaskIds(unassigned.api)).toEqual([]);
    expect((await unassigned.api.call('get', `/portal/tasks/${taskId}/documents`)).status).toBe(404);
    expect((await unassigned.api.call('post', `/portal/tasks/${taskId}/date-proposals`,
      { actual_start: '2026-12-25' })).status).toBe(404);
    expect(await relatedIds(unassigned.api)).not.toContain(taskId);
    expect(await relatedIds(unassigned.api)).not.toContain(orderId);
    const flushOk = await assigned.api.call('post', '/portal/offline/flush-check',
      { actions: [{ id: 'a1', kind: 'portal_date_proposal', po_ref: orderId }] });
    expect(flushOk.body.results[0]).toMatchObject({ allowed: true });

    // The actual start is withdrawn: the portal closes again at once.
    await db.query(`UPDATE task_instances SET actual_start = NULL WHERE id = $1`, [taskId]);
    expect(await portalTaskIds(assigned.api)).toEqual([]);
    expect((await assigned.api.call('get', `/portal/tasks/${taskId}/documents`)).status).toBe(404);

    // Work starts again, then the PO/WO is suspended: locked and shut, and
    // a revived order never reopens it.
    await db.query(`UPDATE task_instances SET actual_start = CURRENT_DATE WHERE id = $1`, [taskId]);
    expect(await portalTaskIds(assigned.api)).toEqual([taskId]);
    await setOrderStatus(orderId, 'Suspended');
    expect(await portalTaskIds(assigned.api)).toEqual([]);
    await setOrderStatus(orderId, 'In Progress');
    expect(await portalTaskIds(assigned.api)).toEqual([]);
  });


  it('a suspended company or member, and an inactive company, close a started assignment at once', async () => {
    await enableGateway();
    await enablePortal();
    const mine = await party();
    const assigned = await acceptedUser(mine);
    const site = await makeSite(db, 5);
    const taskId = await makeTask(db, site, 'B1', 'open');
    await db.query(`UPDATE task_instances SET external_party_id = $1, actual_start = CURRENT_DATE WHERE id = $2`, [mine, taskId]);
    const orderId = await makeOrder(site, mine, `WO-${uniq()}`);
    const made = await admin.api.call('post', '/external-gateway/assignments',
      { user_id: assigned.id, procurement_record_id: orderId, reason: REASON });
    expect(made.status).toBe(201);
    expect(await portalTaskIds(assigned.api)).toEqual([taskId]);
    const flushOf = async () => (await assigned.api.call('post', '/portal/offline/flush-check',
      { actions: [{ id: 'a1', kind: 'portal_date_proposal', po_ref: orderId }] })).body.results[0];
    expect(await flushOf()).toMatchObject({ allowed: true });

    // Company suspended from the portal: the live, actually-started
    // assignment opens nothing -- no task, no related row, no flush.
    await db.query(
      `INSERT INTO external_portal_companies (party_id, suspended_at, suspension_reason)
       VALUES ($1, now(), 'isolation negative test')`, [mine]);
    expect((await assigned.api.call('get', '/portal/tasks')).status).toBe(403);
    expect((await assigned.api.call('get', `/portal/tasks/${taskId}/documents`)).status).toBe(403);
    expect((await assigned.api.call('get', '/portal/related')).status).toBe(403);
    expect(await flushOf()).toMatchObject({ allowed: false, reason: 'company_suspended' });
    await db.query(`UPDATE external_portal_companies SET suspended_at = NULL, suspension_reason = NULL WHERE party_id = $1`, [mine]);
    expect(await portalTaskIds(assigned.api)).toEqual([taskId]);

    // Member suspended: same closure, even though the assignment is live
    // and the work has actually started.
    await db.query(`UPDATE external_portal_members SET status = 'suspended' WHERE user_id = $1`, [assigned.id]);
    expect((await assigned.api.call('get', '/portal/tasks')).status).toBe(403);
    expect((await assigned.api.call('get', '/portal/related')).status).toBe(403);
    expect(await flushOf()).toMatchObject({ allowed: false, reason: 'member_suspended' });
    await db.query(`UPDATE external_portal_members SET status = 'active' WHERE user_id = $1`, [assigned.id]);
    expect(await portalTaskIds(assigned.api)).toEqual([taskId]);

    // Company deactivated in the contractors register: closed, and the
    // offline queue is refused instead of flushing into a dead company.
    await db.query(`UPDATE external_parties SET is_active = false WHERE id = $1`, [mine]);
    expect((await assigned.api.call('get', '/portal/tasks')).status).toBe(403);
    expect((await assigned.api.call('get', '/portal/related')).status).toBe(403);
    expect((await flushOf()).allowed).toBe(false);
  });

  it('the portal tables are closed to the app role, with self RLS policies as defence in depth', async () => {
    const policies = await q<{ tablename: string; policyname: string }>(db,
      `SELECT tablename, policyname FROM pg_policies
        WHERE schemaname = 'public' AND tablename LIKE 'external_portal_%' ORDER BY tablename, policyname`);
    expect(policies.map((p) => `${p.tablename}.${p.policyname}`)).toEqual(expect.arrayContaining([
      'external_portal_date_requests.external_portal_date_requests_self',
      'external_portal_download_links.external_portal_links_self',
      'external_portal_members.external_portal_members_self',
    ]));
    // The self policies carry the whole isolation gate (company + live
    // assignment + work actually started, member/company state included
    // through portal_member_gate), never own-row alone.
    const quals = await q<{ policyname: string; qual: string }>(db,
      `SELECT policyname, qual FROM pg_policies
        WHERE schemaname = 'public' AND tablename LIKE 'external_portal_%'`);
    const qualOf = (n: string) => quals.find((p) => p.policyname === n)?.qual ?? '';
    expect(qualOf('external_portal_date_requests_self')).toContain('portal_task_visible');
    expect(qualOf('external_portal_links_self')).toContain('portal_file_visible');
    const gate = await q<{ def: string }>(db,
      `SELECT pg_get_functiondef('public.portal_member_gate(uuid,uuid)'::regprocedure) AS def`);
    expect(gate[0]!.def).toContain("m.status = 'active'");
    expect(gate[0]!.def).toContain('p.is_active');
    expect(gate[0]!.def).toContain('c.suspended_at IS NULL');
    const visible = await q<{ def: string }>(db,
      `SELECT pg_get_functiondef('public.portal_task_visible(uuid,uuid,uuid)'::regprocedure) AS def`);
    expect(visible[0]!.def).toContain('portal_member_gate');
    expect(visible[0]!.def).toContain('external_assignment_work_started');
    const forced = await q<{ relname: string; relforcerowsecurity: boolean }>(db,
      `SELECT relname, relforcerowsecurity FROM pg_class
        WHERE relnamespace = 'public'::regnamespace AND relname LIKE 'external_portal_%' AND relkind = 'r'`);
    expect(forced.length).toBeGreaterThan(0);
    expect(forced.every((r) => r.relforcerowsecurity)).toBe(true);
    await db.query('SET ROLE sham_app');
    try {
      await expect(db.query(`SELECT * FROM external_portal_members`)).rejects.toThrow(/permission denied/);
      await expect(db.query(`SELECT * FROM external_portal_date_requests`)).rejects.toThrow(/permission denied/);
      await expect(db.query(`SELECT * FROM external_portal_download_links`)).rejects.toThrow(/permission denied/);
    } finally {
      await db.query('RESET ROLE');
    }
  });
});
