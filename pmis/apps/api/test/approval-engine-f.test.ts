import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';
import { SOD_DEFAULT, assertSeparationOfDuties } from '../src/approvals-engine/sod';
import type { AuthContext } from '../src/auth/auth.types';
import type { DbService } from '../src/db/db.service';

/** Migration 9920 (engine F), contract 0.15.9920: one approval record/inbox, scheduler registry codes, cal_* wrappers, entity_lock_state. */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let plain: Actor;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  plain = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [4], modules: null });
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('approval engine (9920)', () => {
  it('is off by default, lists areas incl. consumer areas, and guards writes with the one ETag convention', async () => {
    const cur = await plain.api.call('get', '/approval-engine');
    expect(cur.status).toBe(200);
    expect(cur.body.enabled).toBe(false);
    // Separation of duties is OFF by default (full-settings rule); once an admin enables it, the empty
    // registers list covers every scope and break-glass needs a reason + step-up (9920).
    expect(cur.body.separation_of_duties).toMatchObject({ enabled: false, registers: [], apply_to_admins: true, break_glass_allowed: true });
    expect(cur.body.can_edit).toBe(false);
    const keys = (cur.body.areas as { key: string }[]).map((a) => a.key);
    expect(keys).toContain('workflow_task');
    expect(keys).toContain('pmo_stage_gate');
    expect(keys).toContain('funding');
    const ad = await admin.api.call('get', '/approval-engine');
    expect(ad.body.can_edit).toBe(true);
    const v = ad.body.version as number;
    expect((await plain.api.call('put', '/approval-engine', { enabled: true, stages: [], reason: 'Not allowed' }, { 'If-Match': `"${v}"` })).status).toBe(403);
    expect((await admin.api.call('put', '/approval-engine', { enabled: true, stages: [], reason: 'No tag here' })).status).toBe(428);
    expect((await admin.api.call('put', '/approval-engine', { enabled: true, stages: [] }, { 'If-Match': `"${v}"` })).status).toBe(422);
    expect((await admin.api.call('put', '/approval-engine', { enabled: true, stages: [], reason: 'Stale tag here' }, { 'If-Match': `"${v + 9}"` })).status).toBe(412);
  });

  it('one inbox and decision record answer; escalation tick is a no-op while off', async () => {
    const inbox = await admin.api.call('get', '/approval-engine/inbox');
    expect(inbox.status).toBe(200);
    expect(Array.isArray(inbox.body.items)).toBe(true);
    const dec = await admin.api.call('get', '/approval-engine/decisions');
    expect(dec.status).toBe(200);
    expect(dec.body.enabled).toBe(false);
    const tick = await admin.api.call('post', '/approval-engine/escalation-tick', {});
    expect(tick.status).toBe(200);
    expect(tick.body.notified).toBe(0);
  });

  it('registers every consumer tick once and exposes cal/lock consumer surfaces', async () => {
    const codes = (await db.query(
      "SELECT code FROM job_registry WHERE code IN ('task_due','pmo_ticks','client_setup_overdue','pmo_report_schedules','ext_sync','jira_sync','approval_escalation') ORDER BY code",
    )).rows.map((r: { code: string }) => r.code);
    expect(codes).toEqual(['approval_escalation', 'client_setup_overdue', 'ext_sync', 'jira_sync', 'pmo_report_schedules', 'pmo_ticks', 'task_due']);
    // P0-5: the one registry registers the new PMO/approval loops OFF by default.
    const off = (await db.query(
      "SELECT code FROM job_registry WHERE code IN ('pmo_ticks','approval_escalation','pmo_report_schedules','ext_sync','jira_sync') AND is_active = false ORDER BY code")).rows.map((r: { code: string }) => r.code);
    expect(off).toEqual(['approval_escalation', 'ext_sync', 'jira_sync', 'pmo_report_schedules', 'pmo_ticks']);
    // The one inbox names every approval area, PMO areas included.
    const inbox2 = await admin.api.call('get', '/approval-engine/inbox');
    const areaKeys = (inbox2.body.areas as { key: string }[]).map((a) => a.key);
    for (const k of ['pmo_stage_gate', 'funding', 'contract_amendment', 'allocation', 'change_control']) {
      expect(areaKeys).toContain(k);
    }
    const cal = (await db.query("SELECT cal_overdue_workdays(DATE '2031-03-03', DATE '2031-03-03') AS n, cal_due_date(DATE '2031-03-03', 0) AS d")).rows[0];
    expect(cal.n).toBe(0);
    expect(new Date(cal.d).toISOString().slice(0, 10)).toBe('2031-03-03');
    const quorum = (await db.query("SELECT to_regclass('public.approval_quorum_policies') IS NOT NULL AS ok")).rows[0];
    expect(quorum.ok).toBe(true);
  });

  it('audits separation_of_duties old and new on both sides of approval_engine_update', async () => {
    const cur = await admin.api.call('get', '/approval-engine');
    expect(cur.status).toBe(200);
    const before = cur.body.separation_of_duties as Record<string, unknown>;
    const next = { enabled: true, registers: ['risks'], apply_to_admins: false, break_glass_allowed: false };
    const reason = `SoD audit sides ${Date.now()}`;
    const put = await admin.api.call('put', '/approval-engine',
      { enabled: cur.body.enabled, stages: cur.body.stages, separation_of_duties: next, reason },
      { 'If-Match': `"${cur.body.version}"` });
    expect(put.status).toBe(200);
    expect(put.body.separation_of_duties).toEqual(next);
    const rows = (await db.query(
      `SELECT "before" AS b, "after" AS a FROM audit_log WHERE action = 'approval_engine_update' AND reason = $1`, [reason],
    )).rows as { b: Record<string, unknown>; a: Record<string, unknown> }[];
    expect(rows).toHaveLength(1);
    expect(rows[0]!.b.separation_of_duties).toEqual(before);
    expect(rows[0]!.a.separation_of_duties).toEqual(next);
    // Restore the seeded default so later tests in this file see SoD off again.
    const back = await admin.api.call('put', '/approval-engine',
      { enabled: put.body.enabled, stages: put.body.stages, separation_of_duties: before, reason: 'Restore SoD default after audit test' },
      { 'If-Match': `"${put.body.version}"` });
    expect(back.status).toBe(200);
    expect(back.body.separation_of_duties).toEqual(before);
  });

  it('missing separation_of_duties setting falls back to SOD_DEFAULT (off), never on', async () => {
    expect(SOD_DEFAULT.enabled).toBe(false);
    const auth = { user: { id: 'creator-1' }, state: { isAdmin: false } } as unknown as AuthContext;
    const noRow = { tx: { $queryRaw: async () => [] } } as unknown as DbService;
    // Creator reviewing/approving their own record is allowed while the setting row is absent (seeded off).
    await expect(assertSeparationOfDuties(noRow, auth, 'risks', 'creator-1', undefined, false, 'note')).resolves.toBe('note');
    // The same call is refused once the stored setting enables SoD for the register.
    const onRow = { tx: { $queryRaw: async () => [{ value: { enabled: true, registers: [], apply_to_admins: true, break_glass_allowed: true } }] } } as unknown as DbService;
    await expect(assertSeparationOfDuties(onRow, auth, 'risks', 'creator-1', undefined, false, 'note')).rejects.toMatchObject({ code: 'self_approval_forbidden' });
  });
});
