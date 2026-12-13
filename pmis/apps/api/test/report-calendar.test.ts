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
    const sub = { target_kind: 'report', target_key: 'procurement_status', name: 'Weekly procurement', cadence: 'weekly', weekday: 1, send_time: 8, format: 'pdf', channel: 'in_app' };
    expect((await a.api.call('put', '/exports/subscriptions', sub)).status).toBe(422);
    const { version: _v, can_edit: _c, updated_at: _at, ...cfg } = s.body;
    void _v; void _c; void _at;
    const put = await a.api.call('put', '/exports/calendar/settings', { ...cfg, subscriptions_enabled: true, reason: 'enable subscriptions' });
    expect(put.status).toBe(200);
    const made = await a.api.call('put', '/exports/subscriptions', sub);
    expect(made.status).toBe(200);
    expect(made.body).toMatchObject({ name: 'Weekly procurement', cadence: 'weekly' });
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
});
