import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Api, startApp, superDb } from './helpers';
import { actor, makeSite, makeTask } from './wf-helpers';
import { buildDueSummaryMail, buildDueSummarySubject } from '../src/jobs/jobs.service';
import type { DueSummaryItem } from '../src/jobs/jobs.service';

/** Contract 0.15.4269 (migration 4269): per-channel notification presets + a daily due-date summary e-mail (FT-24). */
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

const tripoli = (part: 'date' | 'hour'): string => {
  const f = new Intl.DateTimeFormat('en-CA', part === 'date' ? { timeZone: 'Africa/Tripoli' } : { timeZone: 'Africa/Tripoli', hourCycle: 'h23', hour: '2-digit' });
  return f.format(new Date());
};

const items = (): DueSummaryItem[] => [
  { task_id: '1', site_code: 'S1', task_code: 'T1', name_en: 'Pour concrete', due: '2026-12-04', bucket: 'overdue' },
  { task_id: '2', site_code: 'S1', task_code: 'T2', name_en: 'Cure slab', due: '2026-12-05', bucket: 'today' },
  { task_id: '3', site_code: 'S2', task_code: 'T3', name_en: 'Strike formwork', due: '2026-12-06', bucket: 'tomorrow' },
];

describe('due summary mail', () => {
  it('groups the tasks by bucket and counts them in the subject', () => {
    expect(buildDueSummarySubject(items())).toBe('Due-date summary: 1 overdue, 1 due today, 1 due tomorrow');
    const mail = buildDueSummaryMail(items());
    expect(mail).toContain('Overdue:\n- S1 T1 — Pour concrete (due 2026-12-04)');
    expect(mail).toContain('Due today:\n- S1 T2 — Cure slab (due 2026-12-05)');
    expect(mail).toContain('Due tomorrow:\n- S2 T3 — Strike formwork (due 2026-12-06)');
    expect(buildDueSummaryMail([])).toBe('Your due-date summary:');
  });
});

describe('notification presets and due summary settings', () => {
  it('defaults, applies a preset (and the per-kind toggles follow), guards the version, and mails the due list at the chosen hour', async () => {
    const { user, api } = await actor(app, db, {});
    expect((await new Api(app).raw('get', '/me/notification-presets')).status).toBe(401);

    const defaults = await api.call('get', '/me/notification-presets');
    expect(defaults.status).toBe(200);
    expect((defaults.body.channels as { channel: string; preset: string }[]).map((c) => `${c.channel}:${c.preset}`)).toEqual([
      'inbox:default', 'email:default', 'browser:default', 'mobile:default',
    ]);

    // a mutation without If-Match is refused; a stale version is a conflict
    expect((await api.call('put', '/me/notification-presets', { channel: 'email', preset: 'focused' })).status).toBe(428);
    expect((await api.call('put', '/me/notification-presets', { channel: 'email', preset: 'focused' }, { 'If-Match': '"99"' })).status).toBe(412);

    const focused = await api.call('put', '/me/notification-presets', { channel: 'email', preset: 'focused' }, { 'If-Match': '*' });
    expect(focused.status).toBe(200);
    const email = (focused.body.channels as { channel: string; preset: string; types: Record<string, boolean>; version: number }[]).find((c) => c.channel === 'email')!;
    expect(email.preset).toBe('focused');
    expect(email.version).toBe(1);
    expect(Object.values(email.types).some((v) => v === false)).toBe(true);
    // the preset took effect in the personal layer: some kinds are now off for e-mail, none for the bell
    const prefs = await api.call('get', '/me/notification-prefs');
    const types = prefs.body.types as { code: string; mandatory: boolean; in_app: boolean; email: boolean }[];
    expect(types.some((v) => v.email === false)).toBe(true);
    expect(types.some((v) => v.in_app === false)).toBe(false);
    expect(types.filter((v) => v.mandatory).every((v) => v.email && v.in_app)).toBe(true);

    const custom = await api.call('put', '/me/notification-presets', { channel: 'inbox', preset: 'custom', types: { task_submitted_review: true } }, { 'If-Match': '*' });
    expect(custom.status).toBe(200);
    const inbox = (custom.body.channels as { channel: string; preset: string; types: Record<string, boolean> }[]).find((c) => c.channel === 'inbox')!;
    expect(inbox.preset).toBe('custom');
    expect(inbox.types.task_submitted_review).toBe(true);
    expect(inbox.types.task_idle).toBe(false);
    expect((await api.call('put', '/me/notification-presets', { channel: 'inbox', preset: 'custom', types: { not_a_type: true } }, { 'If-Match': '*' })).status).toBe(422);
    expect((await api.call('put', '/me/notification-presets', { channel: 'inbox', preset: 'custom', types: {} }, { 'If-Match': '*' })).status).toBe(422);

    // the due summary: defaults off, then on at the current Tripoli hour, assigned scope
    const summaryDefaults = await api.call('get', '/me/due-summary');
    expect(summaryDefaults.body).toMatchObject({ enabled: false, hour: 8, scope: 'assigned', version: 0 });
    const saved = await api.call('put', '/me/due-summary', { enabled: true, hour: Number(tripoli('hour')), scope: 'assigned' }, { 'If-Match': '*' });
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ enabled: true, hour: Number(tripoli('hour')), scope: 'assigned' });
    expect((await api.call('put', '/me/due-summary', { enabled: false }, { 'If-Match': '"99"' })).status).toBe(412);
    expect((await api.call('put', '/me/due-summary', { hour: 24 }, { 'If-Match': '*' })).status).toBe(422);

    // the job's list: an open task due today, ball in the caller's court, is due for the summary mail
    const site = await makeSite(db, 5);
    const taskId = await makeTask(db, site, 'A1', 'open', { dueDate: tripoli('date') });
    await db.query('UPDATE task_instances SET ball_in_court_user_id = $1 WHERE id = $2', [user.id, taskId]);
    const { rows } = await db.query<{ due: { user_id: string; email: string; items: DueSummaryItem[] }[] }>('SELECT due_summary_due() AS due');
    const mine = rows[0]!.due.find((r) => r.user_id === user.id);
    expect(mine).toBeDefined();
    expect(mine!.items.some((i) => i.task_id === taskId && i.bucket === 'today')).toBe(true);
  });
});
