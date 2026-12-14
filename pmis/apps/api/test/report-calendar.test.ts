import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { plainAdmin } from './wf-helpers';
import {
  CALENDAR_DEFAULTS, buildCalendar, expandOccurrences, nextDue, type CalendarItem,
} from '../src/exports/report-calendar.rules';

/** Contract 0.15.11712: scheduling calendar and delivery subscriptions. */
const item = (patch: Partial<CalendarItem>): CalendarItem => ({
  id: 'a', name: 'A', kind: 'report', cadence: 'weekly', weekday: 1, send_time: 8, ...patch,
});

describe('report calendar rules (11712)', () => {
  it('expands cadences, flags weekends and same-hour conflicts', () => {
    // 2026-12-14 is a Monday.
    const occ = expandOccurrences(item({}), '2026-12-14', '2026-12-28', [5, 6]);
    expect(occ.map((o) => o.date)).toEqual(['2026-12-14', '2026-12-21', '2026-12-28']);
    expect(expandOccurrences(item({ cadence: 'daily' }), '2026-12-18', '2026-12-19', [5, 6])
      .map((o) => o.weekend)).toEqual([true, true]); // Friday, Saturday
    expect(expandOccurrences(item({ paused: true }), '2026-12-14', '2026-12-28', [])).toEqual([]);
    const cal = buildCalendar([
      item({ id: '1', name: 'One' }), item({ id: '2', name: 'Two' }), item({ id: '3', name: 'Three' }),
      item({ id: '4', name: 'Later', send_time: 9 }),
    ], '2026-12-14', '2026-12-14', CALENDAR_DEFAULTS);
    expect(cal.total).toBe(4);
    expect(cal.conflicts).toEqual([{ date: '2026-12-14', send_time: 8, count: 3, names: ['One', 'Three', 'Two'] }]);
    expect(cal.days[0]!.load).toBe(4);
    expect(cal.days[0]!.occurrences.filter((o) => o.conflict)).toHaveLength(3);
  });
  it('holidays flag, skip or shift; missed and recipient conflicts surface (8424)', () => {
    const cfg = { ...CALENDAR_DEFAULTS, holidays: ['2026-12-14'], conflict_threshold: 2 };
    const flagged = buildCalendar([item({})], '2026-12-14', '2026-12-14', cfg);
    expect(flagged.days[0]).toMatchObject({ holiday: true, load: 1 });
    expect(flagged.days[0]!.occurrences[0]).toMatchObject({ holiday: true, version_mode: 'follow' });
    expect(buildCalendar([item({})], '2026-12-14', '2026-12-14', { ...cfg, holiday_policy: 'skip' }).total).toBe(0);
    const shifted = buildCalendar([item({})], '2026-12-14', '2026-12-21', { ...cfg, holiday_policy: 'next_working_day' });
    expect(shifted.days.flatMap((d) => d.occurrences.map((o) => o.date))).toContain('2026-12-15');
    const missed = buildCalendar(
      [item({ cadence: 'daily', next_due_at: '2026-12-10T08:00:00Z', recipients: ['u1'] }),
       item({ id: 'b', name: 'B', cadence: 'daily', recipients: ['u1'] })],
      '2026-12-14', '2026-12-14', { ...CALENDAR_DEFAULTS, conflict_threshold: 2 },
      Date.parse('2026-12-16T00:00:00Z'),
    );
    expect(missed.missed.length).toBeGreaterThan(0);
    expect(missed.recipient_conflicts).toEqual([
      { date: '2026-12-14', send_time: 8, recipient: 'u1', names: ['A', 'B'], count: 2 },
    ]);
    const pinned = expandOccurrences(
      item({ definition_version: 3, version_mode: 'pin' }), '2026-12-14', '2026-12-14', [], CALENDAR_DEFAULTS);
    expect(pinned[0]).toMatchObject({ definition_version: 3, version_mode: 'pin' });
  });
  it('computes the next due day per cadence', () => {
    const monday = new Date('2026-12-14T10:00:00Z');
    expect(nextDue({ cadence: 'daily' }, monday)).toBe('2026-12-15');
    expect(nextDue({ cadence: 'weekly', weekday: 1 }, monday)).toBe('2026-12-21');
    expect(nextDue({ cadence: 'monthly', day_of_month: 1 }, monday)).toBe('2027-01-01');
    expect(CALENDAR_DEFAULTS.subscriptions_enabled).toBe(false);
  });
});

let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => { app = await startApp(); db = await superDb(); });
afterAll(async () => { await db.end(); await app.close(); });

describe('report calendar API (11712)', () => {
  it('calendar expands schedules and subscriptions are gated by settings', async () => {
    const a = await plainAdmin(app, db);
    const s = await a.api.call('get', '/exports/calendar/settings');
    expect(s.status).toBe(200);
    expect(s.body).toMatchObject({ calendar_enabled: true, subscriptions_enabled: false });
    const sub = { target_kind: 'report', target_key: 'procurement_status', name: 'Weekly procurement', cadence: 'weekly', weekday: 1, send_time: 8, format: 'pdf', channel: 'in_app', definition_version: 2, version_mode: 'pin' };
    expect((await a.api.call('put', '/exports/subscriptions', sub)).status).toBe(422);
    const { version: _v, can_edit: _c, updated_at: _at, ...cfg } = s.body;
    void _v; void _c; void _at;
    const put = await a.api.call('put', '/exports/calendar/settings', { ...cfg, subscriptions_enabled: true, reason: 'enable subscriptions' });
    expect(put.status).toBe(200);
    const made = await a.api.call('put', '/exports/subscriptions', sub);
    expect(made.status).toBe(200);
    expect(made.body).toMatchObject({ name: 'Weekly procurement', cadence: 'weekly', definition_version: 2, version_mode: 'pin' });
    expect(s.body).toMatchObject({ holiday_policy: 'flag', schedule_version_mode: 'follow', holidays: [] });
    const list = await a.api.call('get', '/exports/subscriptions');
    expect(list.body.items.map((i: { id: string }) => i.id)).toContain(made.body.id);
    expect(list.body.items[0].next_due).toBeTruthy();
    await a.api.call('put', '/exports/schedules', { name: 'Calendar daily', cadence: 'daily', send_time: 8, spec: { parts: ['sites'] } });
    const cal = await a.api.call('get', '/exports/schedules/calendar');
    expect(cal.status).toBe(200);
    expect(cal.body.days).toHaveLength(30);
    expect(cal.body.total).toBeGreaterThan(0);
    expect((await a.api.call('get', '/exports/schedules/calendar?from=2026-01-01&to=2026-12-31')).status).toBe(422);
    expect((await a.api.call('delete', `/exports/subscriptions/${made.body.id}`)).status).toBe(204);
  });

  it('full settings round-trip and missed-run alert fires once per due instant (8424)', async () => {
    const a = await plainAdmin(app, db);
    const s = await a.api.call('get', '/exports/calendar/settings');
    const { version: _v, can_edit: _c, updated_at: _at, ...cfg } = s.body;
    void _v; void _c; void _at;
    const full = {
      ...cfg, conflict_threshold: 2, weekend_days: [5, 6], holidays: ['2026-12-25'],
      holiday_policy: 'next_working_day', missed_alert_hours: 1, max_subscriptions_per_user: 7,
      default_send_time: 9, allowed_formats: ['pdf'], allowed_channels: ['in_app'],
      schedule_version_mode: 'pin', reason: 'full calendar settings',
    };
    const put = await a.api.call('put', '/exports/calendar/settings', full);
    expect(put.status).toBe(200);
    expect(put.body).toMatchObject({
      conflict_threshold: 2, holidays: ['2026-12-25'], holiday_policy: 'next_working_day',
      missed_alert_hours: 1, max_subscriptions_per_user: 7, default_send_time: 9,
      allowed_formats: ['pdf'], allowed_channels: ['in_app'], schedule_version_mode: 'pin',
    });
    const bad = await a.api.call('put', '/exports/calendar/settings', { ...full, holidays: ['25-12-2026'], reason: 'bad holiday' });
    expect(bad.status).toBe(422);
    // An overdue enabled schedule alerts its owner exactly once per due instant.
    const made = await a.api.call('put', '/exports/schedules', { name: 'Missed daily', cadence: 'daily', send_time: 8, spec: { parts: ['sites'] } });
    expect(made.status).toBe(200);
    const mine = (made.body.items as { id: string; name: string }[]).find((i) => i.name === 'Missed daily');
    expect(mine).toBeTruthy();
    await db.query(
      `UPDATE settings SET value = jsonb_build_object('items', (SELECT jsonb_agg(
         CASE WHEN x ->> 'id' = $1 THEN x || jsonb_build_object('next_due_at', (now() - interval '3 days')::text) ELSE x END)
         FROM jsonb_array_elements(value -> 'items') x)) WHERE key = 'master_export.schedules'`, [mine!.id]);
    const first = await db.query('SELECT report_calendar_missed_alerts() AS n');
    expect(first.rows[0].n).toBe(1);
    const second = await db.query('SELECT report_calendar_missed_alerts() AS n');
    expect(second.rows[0].n).toBe(0);
    const notes = await db.query(
      `SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND kind = 'report_schedule_missed'`, [a.user.id]);
    expect(notes.rows[0].n).toBe(1);
    // Pause from the calendar door (the existing save) stops further alerts.
    const paused = await a.api.call('put', '/exports/schedules', { id: mine!.id, name: 'Missed daily', cadence: 'daily', send_time: 10, enabled: false, spec: { parts: ['sites'] } });
    expect(paused.status).toBe(200);
    const cal = await a.api.call('get', '/exports/schedules/calendar');
    expect(cal.status).toBe(200);
    expect(cal.body.days.flatMap((d: { occurrences: { item_id: string }[] }) => d.occurrences)
      .some((o: { item_id: string }) => o.item_id === mine!.id)).toBe(false);
  });
});
