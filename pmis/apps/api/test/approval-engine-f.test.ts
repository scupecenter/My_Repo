import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, makeSite, makeTask, plainAdmin } from './wf-helpers';
import { JobsService } from '../src/jobs/jobs.service';
import { SOD_DEFAULT, assertSeparationOfDuties } from '../src/approvals-engine/sod';
import type { DbDoorService } from '../src/platform/db-door';
import type { AuthContext } from '../src/auth/auth.types';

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
    // The state carries the separation-of-duties configuration: settings view only, not every signed-in user.
    expect((await plain.api.call('get', '/approval-engine')).status).toBe(403);
    const ad = await admin.api.call('get', '/approval-engine');
    expect(ad.status).toBe(200);
    expect(ad.body.enabled).toBe(false);
    expect(ad.body.escalate_workdays).toBe(3);
    // Separation of duties is OFF by default (full-settings rule); once an admin enables it, the empty
    // registers list covers every scope and break-glass needs a reason + step-up (9920).
    expect(ad.body.separation_of_duties).toMatchObject({ enabled: false, registers: [], apply_to_admins: true, break_glass_allowed: true });
    expect(ad.body.can_edit).toBe(true);
    const keys = (ad.body.areas as { key: string }[]).map((a) => a.key);
    expect(keys).toContain('workflow_task');
    expect(keys).toContain('pmo_stage_gate');
    expect(keys).toContain('funding');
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
    // One limit and one order over every source (workflow, site drafts, PMO).
    const one = await admin.api.call('get', '/approval-engine/inbox?limit=1');
    expect(one.body.items.length).toBeLessThanOrEqual(1);
    expect(one.body.count).toBe(one.body.items.length);
    const waiting = (inbox.body.items as { waiting_since: string }[]).map((x) => x.waiting_since);
    expect(waiting).toEqual([...waiting].sort());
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
    // P0-5: the one registry registers the new PMO loops OFF by default;
    // approval_escalation is seeded OFF since 99972 (fail-closed like the
    // other three loops: activation only through the loop-activation
    // screen 99984, with approvals.engine as the second lock).
    // jira_sync is the exception (9625): ON at minutes cadence, because the loop does
    // nothing while the Jira integration itself is off (one activation decision).
    const off = (await db.query(
      "SELECT code FROM job_registry WHERE code IN ('pmo_ticks','approval_escalation','pmo_report_schedules','ext_sync','jira_sync') AND is_active = false ORDER BY code")).rows.map((r: { code: string }) => r.code);
    expect(off).toEqual(['approval_escalation', 'ext_sync', 'pmo_report_schedules', 'pmo_ticks']);
    const seeded = (await db.query(
      "SELECT is_active FROM job_registry WHERE code = 'approval_escalation'")).rows[0];
    expect(seeded.is_active).toBe(false);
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
    const noRow = { rawRows: async () => [] } as unknown as DbDoorService;
    // Creator reviewing/approving their own record is allowed while the setting row is absent (seeded off).
    await expect(assertSeparationOfDuties(noRow, auth, 'risks', 'creator-1', undefined, false, 'note')).resolves.toBe('note');
    // The same call is refused once the stored setting enables SoD for the register.
    const onRow = { rawRows: async () => [{ value: { enabled: true, registers: [], apply_to_admins: true, break_glass_allowed: true } }] } as unknown as DbDoorService;
    await expect(assertSeparationOfDuties(onRow, auth, 'risks', 'creator-1', undefined, false, 'note')).rejects.toMatchObject({ code: 'self_approval_forbidden' });
  });

  it('escalate_workdays and stage register_key round-trip; unknown SoD scope and bad thresholds refused', async () => {
    const cur = await admin.api.call('get', '/approval-engine');
    const stage = { area: 'register_record', register_key: 'risks', seq: 1, name_en: 'Risk review', name_ar: '', rule: 'any_one', is_active: true };
    const put = await admin.api.call('put', '/approval-engine',
      { enabled: cur.body.enabled, escalate_workdays: 5, stages: [stage], separation_of_duties: cur.body.separation_of_duties, reason: 'Escalation threshold and register stage' },
      { 'If-Match': `"${cur.body.version}"` });
    expect(put.status).toBe(200);
    expect(put.body.escalate_workdays).toBe(5);
    expect(put.body.stages).toEqual([stage]);
    const v = put.body.version as number;
    for (const bad of [0, 366, 2.5]) {
      expect((await admin.api.call('put', '/approval-engine',
        { enabled: put.body.enabled, escalate_workdays: bad, stages: put.body.stages, reason: 'Bad threshold' },
        { 'If-Match': `"${v}"` })).status).toBe(422);
    }
    const unknown = await admin.api.call('put', '/approval-engine',
      { enabled: put.body.enabled, stages: put.body.stages, separation_of_duties: { enabled: true, registers: ['no_such_scope'], apply_to_admins: true, break_glass_allowed: true }, reason: 'Unknown scope' },
      { 'If-Match': `"${v}"` });
    expect(unknown.status).toBe(422);
    const dup = await admin.api.call('put', '/approval-engine',
      { enabled: put.body.enabled, stages: put.body.stages, separation_of_duties: { enabled: true, registers: ['risks', 'risks'], apply_to_admins: true, break_glass_allowed: true }, reason: 'Duplicate scope' },
      { 'If-Match': `"${v}"` });
    expect(dup.status).toBe(422);
    // The named scopes are accepted, and the stored state is restored afterwards.
    const named = await admin.api.call('put', '/approval-engine',
      { enabled: put.body.enabled, escalate_workdays: cur.body.escalate_workdays, stages: cur.body.stages, separation_of_duties: { enabled: false, registers: ['workflow_tasks', 'site_creation'], apply_to_admins: true, break_glass_allowed: true }, reason: 'Named scopes accepted' },
      { 'If-Match': `"${v}"` });
    expect(named.status).toBe(200);
    expect(named.body.escalate_workdays).toBe(cur.body.escalate_workdays);
    const back = await admin.api.call('put', '/approval-engine',
      { enabled: named.body.enabled, escalate_workdays: cur.body.escalate_workdays, stages: cur.body.stages, separation_of_duties: cur.body.separation_of_duties, reason: 'Restore approval engine state' },
      { 'If-Match': `"${named.body.version}"` });
    expect(back.status).toBe(200);
  });

  it('tick honours p_now, inbox leaves draft amendments out, catalogue anchor raises, contract documents break-glass', async () => {
    const defs = (await db.query(
      `SELECT pg_get_functiondef('public.approval_escalation_tick(timestamptz)'::regprocedure) AS tick,
              pg_get_functiondef('public.approval_inbox_json(integer)'::regprocedure) AS inbox`)).rows[0];
    expect(defs.tick).toContain('p_now');
    expect(defs.tick).not.toContain('cal_today()');
    expect(defs.inbox).not.toContain("status = 'draft'");
    expect(defs.inbox).toContain('LIMIT lim');
    const root = resolve(process.cwd(), '../..');
    const sql = readFileSync(resolve(root, 'db/sql/9920_engine_f_state_time_locks.sql'), 'utf8');
    const mirror = readFileSync(resolve(process.cwd(), 'prisma/migrations/9920_engine_f_state_time_locks/migration.sql'), 'utf8');
    expect(mirror).toBe(sql);
    expect(sql).toContain("RAISE EXCEPTION 'notif_catalogue: the catalogue anchor was not found'");
    const contract = readFileSync(resolve(root, 'contracts/openapi.yaml'), 'utf8');
    expect(contract).toContain('break_glass_reason');
    expect(contract).toContain('self_approval_forbidden');
    expect(contract).toContain('escalate_workdays');
  });

  it('escalation E2E: engine off is a no-op, engine on notifies the holder once, scheduled loop runs it after guarded activation (99972)', async () => {
    const holder = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
    const site = await makeSite(db, 5);
    const taskId = await makeTask(db, site, 'A2', 'in_review');
    await db.query(
      `UPDATE task_instances SET ball_in_court_user_id = $1, updated_at = now() - interval '30 days' WHERE id = $2`,
      [holder.user.id, taskId],
    );
    const notes = async () =>
      (await db.query(
        `SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND task_id = $2 AND kind = 'approval_escalation'`,
        [holder.user.id, taskId],
      )).rows[0].n as number;
    const cur = await admin.api.call('get', '/approval-engine');
    expect(cur.body.enabled).toBe(false);
    const offTick = await admin.api.call('post', '/approval-engine/escalation-tick', {});
    expect(offTick.body.notified).toBe(0);
    expect(await notes()).toBe(0);
    const put = await admin.api.call('put', '/approval-engine',
      { enabled: true, escalate_workdays: 3, stages: cur.body.stages, separation_of_duties: cur.body.separation_of_duties, reason: 'E2E escalation proof' },
      { 'If-Match': `"${cur.body.version}"` });
    expect(put.status).toBe(200);
    try {
      const tick = await admin.api.call('post', '/approval-engine/escalation-tick', {});
      expect(tick.status).toBe(200);
      expect(tick.body.notified).toBeGreaterThanOrEqual(1);
      expect(await notes()).toBe(1);
      const again = await admin.api.call('post', '/approval-engine/escalation-tick', {});
      expect(again.status).toBe(200);
      expect(await notes()).toBe(1);
      // The scheduled hourly loop is fail-closed while the registry row is
      // OFF, then runs the same tick after activation (the loop-activation
      // screen 99984 is the admin door; here the row is flipped directly to
      // prove the gate, and restored OFF in the finally below). The proof
      // runs this loop's own gated pass, not the whole hourly step: the
      // other loops work on every register, task and notice of the shared
      // test database and wait for rows other test files hold (the
      // notification-policy tick alone took 94 s on CI, see
      // notification-policy-applied.test.ts), so two full policy steps
      // cannot fit this test's limit and say nothing about this loop. The
      // hourly wiring itself is pinned on the source below.
      const jobsSource = readFileSync(resolve(process.cwd(), 'src/jobs/jobs.service.ts'), 'utf8');
      expect(jobsSource).toContain('const approvalEscalation = await this.approvalEscalationTick();');
      const task2 = await makeTask(db, site, 'A4', 'in_approval');
      await db.query(
        `UPDATE task_instances SET ball_in_court_user_id = $1, updated_at = now() - interval '30 days' WHERE id = $2`,
        [holder.user.id, task2],
      );
      const closedResult = await app.get(JobsService).runApprovalEscalationTick();
      expect(closedResult).toBe(0);
      await db.query("UPDATE job_registry SET is_active = true WHERE code = 'approval_escalation'");
      const result = await app.get(JobsService).runApprovalEscalationTick();
      expect(result).toBeGreaterThanOrEqual(1);
      const n2 = (await db.query(
        `SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND task_id = $2 AND kind = 'approval_escalation'`,
        [holder.user.id, task2],
      )).rows[0].n as number;
      expect(n2).toBe(1);
    } finally {
      await db.query("UPDATE job_registry SET is_active = false WHERE code = 'approval_escalation'");
      const back = await admin.api.call('put', '/approval-engine',
        { enabled: false, escalate_workdays: cur.body.escalate_workdays, stages: cur.body.stages, separation_of_duties: cur.body.separation_of_duties, reason: 'Restore engine off after E2E' },
        { 'If-Match': `"${put.body.version}"` });
      expect(back.status).toBe(200);
    }
    const offAgain = await admin.api.call('post', '/approval-engine/escalation-tick', {});
    expect(offAgain.body.notified).toBe(0);
  });
});
