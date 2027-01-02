import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  calendarAuthorizeUrl, calendarCodeExchangeRequest, calendarEventUrl,
  calendarListCalendarsUrl, calendarMissingConfig, calendarSyncConfig,
  calendarWindowListUrl, effectiveInternalStamp, mapProviderCalendar,
  parseCalendarSecret,
} from '../src/calendar/calendar-sync';
import { CalendarSyncService } from '../src/calendar/calendar-sync.service';

const root = join(__dirname, '..', '..', '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');
const REASON = 'calendar sync activation test';

describe('Calendar sync helpers (migration 999672, point 25)', () => {
  it('activation only: complete config has nothing missing, empty lists every value', () => {
    const cfg = calendarSyncConfig({
      client_id: 'client-1', calendar_ids: ['primary', 'primary', ' team '],
      direction: 'inbound', account_email: 'admin@contoso.com',
    });
    expect(cfg.calendar_ids).toEqual(['primary', 'team']);
    expect(cfg.direction).toBe('from_external');
    expect(cfg.sync_interval_minutes).toBe(60);
    expect(calendarMissingConfig('google_calendar', cfg,
      parseCalendarSecret('{"client_secret":"s","refresh_token":"r"}'))).toEqual([]);
    expect(calendarMissingConfig('outlook_calendar', calendarSyncConfig({}), parseCalendarSecret(null)))
      .toEqual(['tenant_id', 'client_id', 'secret.client_secret', 'secret.refresh_token', 'calendar_ids']);
    expect(parseCalendarSecret('bare-secret')).toEqual({ client_secret: 'bare-secret' });
    expect(parseCalendarSecret('{"client_secret":')).toEqual({});
  });

  it('authorize, code exchange, calendar list and window URLs per provider', () => {
    const g = calendarSyncConfig({
      client_id: 'client-1', oauth_redirect_uri: 'https://pmis.example/settings',
      account_email: 'admin@contoso.com',
    });
    const gUrl = calendarAuthorizeUrl('google', g, 'state-1');
    expect(gUrl).toContain('accounts.google.com');
    expect(gUrl).toContain('access_type=offline');
    expect(gUrl).toContain('state=state-1');
    const gExchange = calendarCodeExchangeRequest('google', g, { client_secret: 's' }, 'code-1');
    expect(gExchange.body).toContain('grant_type=authorization_code');
    expect(calendarListCalendarsUrl('google')).toContain('/users/me/calendarList');
    expect(calendarWindowListUrl('google', 'primary', '2026-12-01T00:00:00Z', '2027-06-01T00:00:00Z'))
      .toContain('singleEvents=true');
    expect(calendarEventUrl('google', 'primary', 'ev 1', 'all')).toContain('sendUpdates=all');

    const o = calendarSyncConfig({
      tenant_id: 'tenant-1', client_id: 'client-1',
      oauth_redirect_uri: 'https://pmis.example/settings',
    });
    expect(calendarAuthorizeUrl('outlook', o, 'state-2'))
      .toContain('login.microsoftonline.com/tenant-1/oauth2/v2.0/authorize');
    expect(calendarListCalendarsUrl('outlook')).toBe('https://graph.microsoft.com/v1.0/me/calendars?$top=200');
    expect(calendarWindowListUrl('outlook', 'cal-1', '2026-12-01T00:00:00Z', '2027-06-01T00:00:00Z'))
      .toContain('/calendarView?');
  });

  it('calendar mapping marks the admin selection; the stamp guard stops sync loops', () => {
    expect(mapProviderCalendar('google',
      { id: 'primary', summary: 'Main', primary: true, accessRole: 'owner' }, ['primary']))
      .toEqual({ id: 'primary', name: 'Main', primary: true, can_edit: true, selected: true });
    expect(mapProviderCalendar('outlook',
      { id: 'cal-2', name: 'Team', isDefaultCalendar: false, canEdit: false }, []))
      .toEqual({ id: 'cal-2', name: 'Team', primary: false, can_edit: false, selected: false });
    // A meeting just written from the external side keeps the synced stamp, so
    // the next pass does not push it back out as a fresh internal edit.
    expect(effectiveInternalStamp({
      meeting_updated_at: '2026-12-22T10:05:00Z',
      link_synced_at: '2026-12-22T10:05:00Z',
      link_external_updated_at: '2026-12-22T10:00:00Z',
      external_updated_at: '2026-12-22T10:00:00Z',
    })).toBe('2026-12-22T10:00:00Z');
    expect(effectiveInternalStamp({
      meeting_updated_at: '2026-12-22T11:00:00Z',
      link_synced_at: '2026-12-22T10:05:00Z',
      link_external_updated_at: '2026-12-22T10:00:00Z',
      external_updated_at: '2026-12-22T10:00:00Z',
    })).toBe('2026-12-22T11:00:00Z');
  });
});

describe('Calendar sync wiring (migration 999672)', () => {
  it('migration and mirror match; kinds, doors, RLS, job and KEEP are wired', () => {
    const migration = read('apps/api/prisma/migrations/202701021528_calendar_sync_google_outlook/migration.sql');
    expect(read('db/sql/202701021528_calendar_sync_google_outlook.sql')).toBe(migration);
    for (const needle of [
      "'google_calendar'", "'outlook_calendar'", 'calendar_sync_links',
      'calendar_sync_runs', 'calendar_oauth_states', 'cal_sync_job_setting',
      'cal_sync_meeting_apply', 'cal_sync_oauth_state_consume',
      "'calendar_sync', 'Google/Outlook calendar synchronization'",
      'FORCE ROW LEVEL SECURITY', "'calendar_sync_links', 'calendar_sync_runs', 'calendar_oauth_states'",
    ]) expect(migration).toContain(needle);
    expect(read('db/sql/app_grants.sql')).toContain(
      'REVOKE ALL ON calendar_sync_links, calendar_sync_runs, calendar_oauth_states');
    expect(read('apps/api/src/jobs/job-gate.ts')).toContain("'calendar_sync'");
    expect(read('apps/api/src/calendar/calendar-sync.service.ts')).toContain('scheduledPass');
    expect(read('apps/web/src/pages/settings/ExternalIntegrations.tsx'))
      .toContain('google_calendar');
    expect(read('contracts/openapi.yaml')).toContain('/calendar/synchronization');
  });
});

describe('Calendar sync journey with mock providers (migration 999672)', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  function harness(enabled = true) {
    const doors: string[] = [];
    const config = {
      client_id: 'client-1', tenant_id: 'tenant-1', account_email: 'admin@contoso.com',
      oauth_redirect_uri: 'https://pmis.example/settings/integrations',
      calendar_ids: ['primary'], direction: 'two_way', sync_enabled: true,
      sync_interval_minutes: 60,
    };
    const ext = {
      integrationSetting: vi.fn(async () => ({
        enabled, config,
        secret: JSON.stringify({ client_secret: 'shh', refresh_token: 'rt-1' }),
      })),
      integrationSettingForJob: vi.fn(async () => ({
        enabled, config,
        secret: JSON.stringify({ client_secret: 'shh', refresh_token: 'rt-1' }),
      })),
      integrationDoor: vi.fn(async (sql: { strings: string[] }) => {
        const text = sql.strings.join('?');
        doors.push(text);
        if (text.includes('cal_sync_meetings_json')) {
          return { items: [{
            id: '11111111-1111-4111-8111-111111111111', title: 'Rollout review',
            body: 'Weekly', location: 'Tripoli', starts_at: '2026-12-23T10:00:00Z',
            ends_at: '2026-12-23T11:00:00Z', status: 'scheduled',
            updated_at: '2026-12-22T09:00:00Z', attendees: ['a@contoso.com'],
          }] };
        }
        if (text.includes('cal_sync_links_json')) return { items: [] };
        if (text.includes('cal_sync_meeting_apply')) {
          return { id: '22222222-2222-4222-8222-222222222222', updated_at: '2026-12-22T10:00:00Z' };
        }
        if (text.includes('cal_sync_status_json')) {
          return { kind: 'google_calendar', enabled, links: 0, last_run: null };
        }
        return { ok: true };
      }),
      integrationDoorJob: vi.fn(async (sql: { strings: string[] }) => {
        doors.push(`job:${sql.strings.join('?')}`);
        return { ok: true, items: [] };
      }),
      saveSetting: vi.fn(async () => ({ kind: 'google_calendar' })),
    };
    const calls: { url: string; method: string }[] = [];
    const transport = vi.fn(async (url: string, init: { method?: string } = {}) => {
      const u = String(url);
      calls.push({ url: u, method: init.method ?? 'GET' });
      const json = (body: unknown, status = 200) => ({
        status, ok: status >= 200 && status < 300, text: JSON.stringify(body),
        host: new URL(u).hostname, pinnedAddresses: 1,
      });
      if (u.includes('oauth2.googleapis.com/token') || u.includes('/oauth2/v2.0/token')) {
        return json({ access_token: 'at-1', refresh_token: 'rt-2', expires_in: 3600 });
      }
      if (u.includes('/users/me/calendarList')) {
        return json({ items: [
          { id: 'primary', summary: 'Main', primary: true, accessRole: 'owner' },
          { id: 'team@contoso.com', summary: 'Team', accessRole: 'reader' },
        ] });
      }
      if (u.includes('/me/calendars')) {
        return json({ value: [
          { id: 'cal-1', name: 'Calendar', isDefaultCalendar: true, canEdit: true },
        ] });
      }
      if (u.includes('/calendars/primary/events') && (init.method ?? 'GET') === 'GET') {
        return json({ items: [{
          id: 'ext-1', summary: 'Vendor call', status: 'confirmed',
          start: { dateTime: '2026-12-24T10:00:00Z' }, end: { dateTime: '2026-12-24T11:00:00Z' },
          updated: '2026-12-22T08:00:00Z', attendees: [{ email: 'v@vendor.example' }],
        }] });
      }
      if (u.includes('/calendars/primary/events') && init.method === 'POST') {
        return json({
          id: 'ext-2', summary: 'Rollout review', status: 'confirmed',
          start: { dateTime: '2026-12-23T10:00:00Z' }, end: { dateTime: '2026-12-23T11:00:00Z' },
          updated: '2026-12-22T10:00:00Z',
        });
      }
      return json({ items: [], value: [] });
    });
    const svc = new CalendarSyncService(ext as never, {} as never, { jobsEnabled: false } as never);
    svc.transport = transport as never;
    return { svc, ext, doors, calls, transport };
  }

  it('link account, pick calendars, test, dry-run and two-way sync', async () => {
    const { svc, ext, doors } = harness();
    const start = await svc.oauthStart('google_calendar', { reason: REASON }) as { authorize_url: string };
    expect(start.authorize_url).toContain('accounts.google.com');
    const linked = await svc.oauthCallback('google_calendar',
      { code: 'code-1', state: 'state-value-123456', reason: REASON });
    expect(linked).toEqual({ kind: 'google_calendar', connected: true });
    const saved = (ext.saveSetting.mock.calls[0] as unknown[])[1] as { secret: string };
    expect(JSON.parse(saved.secret)).toEqual({ client_secret: 'shh', refresh_token: 'rt-2' });

    const calendars = await svc.listCalendars('google_calendar') as {
      items: { id: string; selected: boolean }[];
    };
    expect(calendars.items.map((c) => [c.id, c.selected]))
      .toEqual([['primary', true], ['team@contoso.com', false]]);
    const outlook = await svc.listCalendars('outlook_calendar') as { items: { id: string }[] };
    expect(outlook.items[0]?.id).toBe('cal-1');

    const test = await svc.testConnection('google_calendar', { reason: REASON });
    expect(test).toMatchObject({ ok: true, calendars: 2, selected: 1 });

    const dry = await svc.synchronize('google_calendar', { dry_run: true, reason: REASON }) as {
      applied: number; counts: Record<string, number>;
    };
    expect(dry.applied).toBe(0);
    expect(dry.counts).toMatchObject({ create_external: 1, create_internal: 1 });

    const run = await svc.synchronize('google_calendar', { dry_run: false, reason: REASON }) as {
      applied: number; failed: number;
    };
    expect(run.applied).toBe(2);
    expect(run.failed).toBe(0);
    expect(doors.some((d) => d.includes('cal_sync_meeting_apply'))).toBe(true);
    expect(doors.some((d) => d.includes('cal_sync_link_save'))).toBe(true);
    expect(doors.some((d) => d.includes('cal_sync_run_record'))).toBe(true);
    expect(JSON.stringify(run)).not.toContain('shh');
    expect(JSON.stringify(run)).not.toContain('rt-1');
  });

  it('off kind refuses before any provider call; provider refusal is loud', async () => {
    const off = harness(false);
    await expect(off.svc.listCalendars('google_calendar')).rejects.toMatchObject({ opts: { detail: expect.stringMatching(/is off/) } });
    expect(off.calls).toHaveLength(0);

    const { svc } = harness();
    svc.transport = (async () => ({
      status: 400, ok: false, text: JSON.stringify({ error: 'invalid_grant' }),
      host: 'oauth2.googleapis.com', pinnedAddresses: 1,
    })) as never;
    await expect(svc.testConnection('google_calendar', { reason: REASON }))
      .rejects.toThrow(/refused the linked account/);
  });
});
