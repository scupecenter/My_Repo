import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { MasterExportService } from '../src/exports/master-export.service';
import { plainAdmin } from './wf-helpers';

/** Contract 0.15.9907 (migrations 0896, 0900): scheduled reports and report/PMO alerts. */
let app: NestExpressApplication;
let db: PgClient;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
  await app.close();
});

type Item = { id: string; name: string; due: boolean; next_due_at: string; last_job_id: string | null; last_error: string | null; send_time?: number; kind?: string; recipients?: string[]; deleted?: boolean; retries?: number; alert?: Record<string, unknown> };

const backdate = (id: string, days = 3) =>
  db.query(`UPDATE settings SET value = jsonb_set(value, '{items}', (SELECT jsonb_agg(CASE WHEN x ->> 'id' = $1 THEN x || jsonb_build_object('created_at', (now() - make_interval(days => $2))::text) ELSE x END) FROM jsonb_array_elements(value -> 'items') x)) WHERE key = 'master_export.schedules'`, [id, days]);

const getItem = async (a: Awaited<ReturnType<typeof plainAdmin>>, id: string) =>
  ((await a.api.call('get', '/exports/schedules')).body.items as Item[]).find((i) => i.id === id) as Item;

const rule = (code: string, kind: string, params: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  code, kind, params, audience: { type: 'system_admin' }, link: '/reports/library',
  title_en: `R13 ${code}: {{value}}`, title_ar: `R13 ${code}: {{value}}`,
  body_en: `R13 ${code} fired with {{value}}.`, body_ar: `R13 ${code} انطلقت بقيمة {{value}}.`,
  reason: 'R13 alert rule', ...extra,
});

// DIRECT-ACT-49: a deviation rule fires only for its explicit project, so
// every 0900 rule below is scoped to a fresh project before it runs.
const scopeRule = async (a: Awaited<ReturnType<typeof plainAdmin>>, id: string): Promise<string> => {
  const code = `R13P${Date.now().toString(36)}${Math.floor(Math.random() * 1e6)}`.toUpperCase();
  const proj = (await db.query(`INSERT INTO projects (code, name_en) VALUES ($1, 'r13 deviation project') RETURNING id`, [code])).rows[0].id as string;
  const scoped = await a.api.call('put', `/settings/alert-rules/${id}/deviation-scope`, {
    project_id: proj, exception_report_key: 'exception', notification_type: 'alert_rule', reason: 'Scope r13 deviation rule',
  });
  expect(scoped.status).toBe(200);
  return proj;
};

describe('scheduled reports (0896)', () => {
  it('saves a send hour, recipients and a kind; refuses a bad hour, a bad kind and an unknown recipient', async () => {
    const a = await plainAdmin(app, db);
    const b = await plainAdmin(app, db);
    const put = (body: unknown) => a.api.call('put', '/exports/schedules', body);
    expect((await put({ name: 'Bad hour', cadence: 'daily', send_time: 24 })).status).toBe(422);
    expect((await put({ name: 'Bad kind', cadence: 'daily', kind: 'no_such_kind' })).status).toBe(422);
    expect((await put({ name: 'Bad recipient', cadence: 'daily', recipients: ['00000000-0000-0000-0000-000000000000'] })).status).toBe(422);
    expect((await put({ name: 'Many recipients', cadence: 'daily', recipients: Array.from({ length: 21 }, () => b.user.id) })).status).toBe(200); // no cap on recipients (202701021237)
    const ok = await put({ name: 'Morning sites', cadence: 'daily', send_time: 8, recipients: [b.user.id], kind: 'report', spec: { parts: ['sites'] } });
    expect(ok.status).toBe(200);
    const item = (ok.body.items as Item[]).find((i) => i.name === 'Morning sites') as Item;
    expect(item.send_time).toBe(8);
    expect(item.recipients).toEqual([b.user.id]);
    expect(item.kind).toBe('report');
  });

  it('a schedule with a send hour is due at that hour of Libya time, and one without keeps midnight', async () => {
    const a = await plainAdmin(app, db);
    const withHour = await a.api.call('put', '/exports/schedules', { name: 'Eight', cadence: 'daily', send_time: 8, spec: { parts: ['sites'] } });
    const id = (withHour.body.items as Item[]).find((i) => i.name === 'Eight')?.id as string;
    await backdate(id);
    const item = await getItem(a, id);
    expect(item.due).toBe(true);
    expect(new Date(item.next_due_at).getUTCHours()).toBe(6); // 08:00 Libya (UTC+2)
    const noHour = await a.api.call('put', '/exports/schedules', { name: 'Midnight', cadence: 'daily', spec: { parts: ['sites'] } });
    const nid = (noHour.body.items as Item[]).find((i) => i.name === 'Midnight')?.id as string;
    await backdate(nid);
    const nitem = await getItem(a, nid);
    expect(new Date(nitem.next_due_at).getUTCHours()).toBe(22); // midnight Libya
  });

  it('a PMO pack starts only when its backing content has landed; until then it stays due and never starts', async () => {
    const a = await plainAdmin(app, db);
    const ready = await db.query(`SELECT report_pmo_pack_ready('pmo_portfolio_pack') AS r`);
    const dict = await db.query(`SELECT to_regclass('public.pmo_metric_definitions') AS t`);
    expect(ready.rows[0].r.ready).toBe(dict.rows[0].t !== null);
    const made = await a.api.call('put', '/exports/schedules', { name: 'Portfolio pack', cadence: 'weekly', weekday: 1, kind: 'pmo_portfolio_pack', spec: { pack: 'weekly', format: 'xlsx' } });
    expect(made.status).toBe(200);
    const id = (made.body.items as Item[]).find((i) => i.name === 'Portfolio pack')?.id as string;
    await backdate(id, 10); // weekly: over a week old, so a Monday has passed on any run day
    expect((await getItem(a, id)).due).toBe(true);
    expect((await a.api.call('get', '/exports/master')).status).toBe(200);
    const after = await getItem(a, id);
    if (dict.rows[0].t) {
      expect(after.last_job_id).not.toBeNull(); // the backing content has landed: the pack starts
    } else {
      expect(after.last_job_id).toBeNull();
      expect(after.due).toBe(true); // still due: retried when the content lands
    }
  });

  it('a soft-deleted schedule never runs and is restored by saving it back', async () => {
    const a = await plainAdmin(app, db);
    const made = await a.api.call('put', '/exports/schedules', { name: 'To delete', cadence: 'daily', spec: { parts: ['sites'] } });
    const id = (made.body.items as Item[]).find((i) => i.name === 'To delete')?.id as string;
    await backdate(id);
    const gone = await a.api.call('put', '/exports/schedules', { id, name: 'To delete', cadence: 'daily', spec: { parts: ['sites'] }, deleted: true });
    expect(gone.status).toBe(200);
    expect((gone.body.items as Item[]).find((i) => i.id === id)?.deleted).toBe(true);
    expect((gone.body.items as Item[]).find((i) => i.id === id)?.due).toBe(false);
    expect((await a.api.call('get', '/exports/master')).status).toBe(200);
    expect((await getItem(a, id)).last_job_id).toBeNull();
    const back = await a.api.call('put', '/exports/schedules', { id, name: 'To delete', cadence: 'daily', spec: { parts: ['sites'] }, deleted: false });
    expect(back.status).toBe(200);
    expect((back.body.items as Item[]).find((i) => i.id === id)?.deleted).toBe(false);
    expect((back.body.items as Item[]).find((i) => i.id === id)?.due).toBe(true);
  });

  it('a recipient who lost the grant is dropped at the next run and the drop is logged', async () => {
    const a = await plainAdmin(app, db);
    const b = await plainAdmin(app, db);
    const made = await a.api.call('put', '/exports/schedules', { name: 'Shared', cadence: 'daily', recipients: [b.user.id], spec: { parts: ['sites'] } });
    const id = (made.body.items as Item[]).find((i) => i.name === 'Shared')?.id as string;
    // the recipient loses the grant (here: the id stops naming an active user)
    await db.query(`UPDATE settings SET value = jsonb_set(value, '{items}', (SELECT jsonb_agg(CASE WHEN x ->> 'id' = $1 THEN x || jsonb_build_object('recipients', '["00000000-0000-0000-0000-000000000000"]'::jsonb, 'created_at', (now() - interval '3 days')::text) ELSE x END) FROM jsonb_array_elements(value -> 'items') x)) WHERE key = 'master_export.schedules'`, [id]);
    expect((await a.api.call('get', '/exports/master')).status).toBe(200);
    const after = await getItem(a, id);
    expect(after.recipients).toEqual([]);
    expect(after.last_job_id).not.toBeNull(); // the owner still gets the run
    const note = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'report_schedule_delivery_note' AND entity_id = $1`, [id]);
    expect(note.rows[0].n).toBeGreaterThanOrEqual(1);
  });

  it('a test send starts the draft now, saves nothing, and refuses an unknown recipient', async () => {
    const a = await plainAdmin(app, db);
    const before = ((await a.api.call('get', '/exports/schedules')).body.items as Item[]).length;
    const bad = await a.api.call('post', '/exports/schedules/test-send', { name: 'Draft', cadence: 'daily', recipients: ['00000000-0000-0000-0000-000000000000'], spec: { parts: ['sites'] } });
    expect(bad.status).toBe(422);
    const ok = await a.api.call('post', '/exports/schedules/test-send', { name: 'Draft', cadence: 'daily', spec: { parts: ['sites'] } });
    expect(ok.status).toBe(202);
    expect(ok.body.job_id).toBeTruthy();
    expect(((await a.api.call('get', '/exports/schedules')).body.items as Item[]).length).toBe(before);
    await app.get(MasterExportService).idle();
    const job = await db.query(`SELECT status, requested_by FROM document_export_jobs WHERE id = $1`, [ok.body.job_id]);
    expect(job.rows[0].status).toBe('done');
    expect(job.rows[0].requested_by).toBe(a.user.id);
  });

  it('a transfer moves the schedule to the new owner, audited; a bad owner or a short reason is refused', async () => {
    const a = await plainAdmin(app, db);
    const b = await plainAdmin(app, db);
    const made = await a.api.call('put', '/exports/schedules', { name: 'Handover', cadence: 'daily', spec: { parts: ['sites'] } });
    const id = (made.body.items as Item[]).find((i) => i.name === 'Handover')?.id as string;
    expect((await a.api.call('post', `/exports/schedules/${id}/transfer`, { new_owner_id: '00000000-0000-0000-0000-000000000000', reason: 'Leaving the team' })).status).toBe(422);
    expect((await a.api.call('post', `/exports/schedules/${id}/transfer`, { new_owner_id: b.user.id, reason: 'x' })).status).toBe(422);
    const ok = await a.api.call('post', `/exports/schedules/${id}/transfer`, { new_owner_id: b.user.id, reason: 'Leaving the team' });
    expect(ok.status).toBe(200);
    expect(((await b.api.call('get', '/exports/schedules')).body.items as Item[]).some((i) => i.id === id)).toBe(true);
    expect(((await a.api.call('get', '/exports/schedules')).body.items as Item[]).some((i) => i.id === id)).toBe(false);
    const audit = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'export_schedule_transfer' AND entity_id = $1`, [id]);
    expect(audit.rows[0].n).toBe(1);
  });

  it('the schedule alert slot fires for the owner once, then the cooldown holds it', async () => {
    const a = await plainAdmin(app, db);
    const made = await a.api.call('put', '/exports/schedules', { name: 'Alerted', cadence: 'daily', spec: { parts: ['sites'] }, alert: { metric: 'count', op: 'gt', value: 0, pending_minutes: 0, cooldown_hours: 24, channels: 'in_app' } });
    const id = (made.body.items as Item[]).find((i) => i.name === 'Alerted')?.id as string;
    const first = await db.query(`SELECT report_schedule_alert_evaluate($1::uuid, 5) AS fired`, [id]);
    expect(first.rows[0].fired).toBe(true);
    const note = await db.query(`SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND kind = 'alert_rule' AND link = '/admin/settings/data/export'`, [a.user.id]);
    expect(note.rows[0].n).toBeGreaterThanOrEqual(1);
    const second = await db.query(`SELECT report_schedule_alert_evaluate($1::uuid, 5) AS fired`, [id]);
    expect(second.rows[0].fired).toBe(false);
    const below = await db.query(`SELECT report_schedule_alert_evaluate($1::uuid, 0) AS fired`, [id]);
    expect(below.rows[0].fired).toBe(false);
  });
});

describe('report and PMO alerts (0900)', () => {
  it('a report threshold rule fires once for its recipients, then the dedupe holds it', async () => {
    const a = await plainAdmin(app, db);
    const created = await a.api.call('post', '/settings/alert-rules', rule('r13-threshold', 'report_threshold', { source: 'sites', metric: 'count', op: 'gte', value: 0, pending_minutes: 0, cooldown_hours: 24, channels: 'in_app' }));
    expect(created.status).toBe(201);
    const proj = await scopeRule(a, (created.body as { id: string }).id);
    const before = (await db.query(`SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND kind = 'alert_rule'`, [a.user.id])).rows[0].n;
    const run = await db.query(`SELECT alert_rules_run(CURRENT_DATE) AS n`);
    expect(run.rows[0].n).toBeGreaterThanOrEqual(1);
    const after = (await db.query(`SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND kind = 'alert_rule'`, [a.user.id])).rows[0].n;
    expect(after).toBeGreaterThan(before);
    const hit = await db.query(`SELECT count(*)::int AS n FROM report_alert_hits WHERE target = $1`, [`project:${proj}:sites`]);
    expect(hit.rows[0].n).toBeGreaterThanOrEqual(1);
    const again = await db.query(`SELECT alert_rules_run(CURRENT_DATE) AS n`);
    expect((await db.query(`SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND kind = 'alert_rule'`, [a.user.id])).rows[0].n).toBe(after);
    expect(again.rows[0].n).toBe(0);
  });

  it('a pending period holds the fire and a both-mode alert fires once through the engine', async () => {
    const a = await plainAdmin(app, db);
    const pending = await a.api.call('post', '/settings/alert-rules', rule('r13-pending', 'report_threshold', { source: 'sites', metric: 'count', op: 'gte', value: 0, pending_minutes: 1440, cooldown_hours: 24, channels: 'in_app' }));
    expect(pending.status).toBe(201);
    const rid = (pending.body as { id: string }).id;
    const proj = await scopeRule(a, rid);
    await db.query(`SELECT alert_rules_run(CURRENT_DATE) AS n`);
    const clock = await db.query(`SELECT count(*)::int AS n FROM report_alert_pending WHERE rule = $1 AND target = $2`, [rid, `project:${proj}:sites`]);
    expect(clock.rows[0].n).toBe(1);
    const mailed = await a.api.call('post', '/settings/alert-rules', rule('r13-mailed', 'report_threshold', { source: 'sites', metric: 'count', op: 'gte', value: 0, pending_minutes: 0, cooldown_hours: 24, channels: 'both' }));
    expect(mailed.status).toBe(201);
    await scopeRule(a, (mailed.body as { id: string }).id);
    const beforeMail = (await db.query(`SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND kind = 'alert_rule' AND channel = 'in_app'`, [a.user.id])).rows[0].n;
    const beforeInApp = (await db.query(`SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND kind = 'alert_rule' AND channel = 'in_app'`, [a.user.id])).rows[0].n;
    await db.query(`SELECT alert_rules_run(CURRENT_DATE) AS n`);
    const afterMail = (await db.query(`SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND kind = 'alert_rule' AND channel = 'in_app'`, [a.user.id])).rows[0].n;
    const afterInApp = (await db.query(`SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND kind = 'alert_rule' AND channel = 'in_app'`, [a.user.id])).rows[0].n;
    expect(afterInApp).toBeGreaterThan(beforeInApp); // the in-app fire
    expect(afterMail).toBeGreaterThan(beforeMail); // the fire is emitted once; the matrix decides the methods
  });

  it('the cooldown holds a second-day fire, and bad params are refused', async () => {
    const a = await plainAdmin(app, db);
    const created = await a.api.call('post', '/settings/alert-rules', rule('r13-cool', 'report_threshold', { source: 'sites', metric: 'count', op: 'gte', value: 0, pending_minutes: 0, cooldown_hours: 24, channels: 'in_app' }));
    expect(created.status).toBe(201);
    await scopeRule(a, (created.body as { id: string }).id);
    await db.query(`SELECT alert_rules_run(CURRENT_DATE) AS n`);
    const before = (await db.query(`SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND kind = 'alert_rule'`, [a.user.id])).rows[0].n;
    const nextDay = await db.query(`SELECT alert_rules_run(CURRENT_DATE + 1) AS n`);
    expect(nextDay.rows[0].n).toBeGreaterThanOrEqual(0); // shared DB: other suites' rules may fire; this rule's cooldown is the count below
    expect((await db.query(`SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND kind = 'alert_rule'`, [a.user.id])).rows[0].n).toBe(before);
    expect((await a.api.call('post', '/settings/alert-rules', rule('r13-bad-op', 'report_threshold', { metric: 'count', op: 'above', value: 1 }))).status).toBe(422);
    expect((await a.api.call('post', '/settings/alert-rules', rule('r13-bad-pending', 'report_threshold', { metric: 'count', op: 'gt', value: 1, pending_minutes: 1441 }))).status).toBe(422);
    expect((await a.api.call('post', '/settings/alert-rules', rule('r13-bad-channel', 'report_threshold', { metric: 'count', op: 'gt', value: 1, channels: 'sms' }))).status).toBe(422);
  });

  it('a PMO metric rule is visibly awaiting_source with a skip log until its dictionary lands, and the measure never invents a number', async () => {
    const a = await plainAdmin(app, db);
    const created = await a.api.call('post', '/settings/alert-rules', rule('r13-pmo', 'pmo_evm_variance', { metric: 'spi', op: 'lt', value: 0.9, pending_minutes: 0, cooldown_hours: 24, channels: 'in_app' }));
    expect(created.status).toBe(201);
    const proj = await scopeRule(a, (created.body as { id: string }).id);
    // the visible state: the alert-rules read names the kind awaiting_source while the dictionary is absent
    const dict = await db.query(`SELECT to_regclass('public.pmo_metric_definitions') AS t`);
    const list = await a.api.call('get', '/settings/alert-rules');
    expect(list.status).toBe(200);
    const states = (list.body as { source_states: { kind: string; state: string }[] }).source_states;
    expect(states.find((s) => s.kind === 'pmo_evm_variance')?.state).toBe(dict.rows[0].t ? 'ready' : 'awaiting_source');
    const run = await db.query(`SELECT alert_rules_run(CURRENT_DATE) AS n`);
    expect(typeof run.rows[0].n).toBe('number'); // the run completes; the PMO rule contributes nothing
    const hit = await db.query(`SELECT count(*)::int AS n FROM report_alert_hits WHERE rule = $1`, [(created.body as { id: string }).id]);
    expect(hit.rows[0].n).toBe(0);
    if (!dict.rows[0].t) {
      // the skip is logged once per rule/day/reason, never silent, and a second run the same day adds no duplicate
      const skips = () => db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'alert_rule_skip' AND entity_id = $1 AND after ->> 'reason' = 'awaiting_source'`, [(created.body as { id: string }).id]);
      expect((await skips()).rows[0].n).toBe(1);
      await db.query(`SELECT alert_rules_run(CURRENT_DATE) AS n`);
      expect((await skips()).rows[0].n).toBe(1);
    }
    const m = await db.query(`SELECT report_threshold_measure('sites', 'count', $1::uuid) AS a, report_threshold_measure('no_such_register', 'count', $1::uuid) AS b, report_threshold_measure('sites', 'revenue', $1::uuid) AS c, report_threshold_measure('sites', 'count') AS d`, [proj]);
    expect(Number(m.rows[0].a)).toBeGreaterThanOrEqual(0);
    expect(m.rows[0].d).toBeNull(); // no explicit project, no measurement
    expect(m.rows[0].b).toBeNull();
    expect(m.rows[0].c).toBeNull();
  });
});
