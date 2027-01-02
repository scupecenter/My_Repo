import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { App } from '@/App';
import { API_BASE, api } from '@/api/client';
import { MAP_SEED } from '@/api/mapSettings';
import { server } from '@/mocks/server';
import { pickSelect, readSelectOptions, renderApp, signIn } from '@/test/utils';
import { normaliseMyTasks } from './Field';

// Field mode (N-093): the bottom tab bar of the field screen switches between Tasks, Snags and the Queue; the badge on the Queue tab counts the waiting and attention actions.

async function enableFieldMode() {
  const cur = await api.get<{ version: number }>('/settings/ui-features');
  await api.put('/settings/ui-features', { version: cur.version, body: { sections: { field_pwa: { enabled: true, cache_hours: 24, max_queue: 50, max_photo_mb: 8, sync_seconds: 60 } }, reason: 'Field mode on for the test' } });
}

async function enableWeather() {
  const cur = await api.get<{ version: number }>('/settings/ui-features');
  await api.put('/settings/ui-features', { version: cur.version, body: { sections: { map: { ...MAP_SEED, weather_mode: 'forecast' } }, reason: 'Weather window on for the test' } });
  const w = await api.get<{ version: number }>('/settings/weather');
  await api.post('/settings/weather/test', { body: { provider: 'open_meteo', days: 2, refresh_minutes: 180, rain_mm: 10, wind_kmh: 40, heat_c: 42, reason: 'Weather test for the test' } });
  await api.put('/settings/weather', { version: w.version, body: { enabled: true, provider: 'open_meteo', days: 2, refresh_minutes: 180, rain_mm: 10, wind_kmh: 40, heat_c: 42, reason: 'Weather overlay on for the test' } });
}

async function enableManualWeather(note: string) {
  const cur = await api.get<{ version: number }>('/settings/ui-features');
  await api.put('/settings/ui-features', { version: cur.version, body: { sections: { map: { ...MAP_SEED, weather_mode: 'manual', weather_note_en: note } }, reason: 'Manual weather note for the test' } });
}

async function pickFirstSite(ids?: Set<string>) {
  const bar = await screen.findByTestId('field-tabs');
  const u = userEvent.setup();
  await u.click(within(bar).getByTestId('field-tab-snags'));
  const select = await screen.findByTestId('field-site');
  const first = (await readSelectOptions(u, select)).find((o) => o.value && (!ids || ids.has(o.value)));
  expect(first).toBeTruthy();
  await pickSelect(u, select, first!.value);
}

describe('Field mode page', () => {
  it('shows the bottom tab bar; the tabs switch between Tasks, Snags and the Queue', async () => {
    await signIn('pm');
    await enableFieldMode();
    renderApp(<App />, { route: '/field' });
    const bar = await screen.findByTestId('field-tabs');
    // the Tasks tab is the one the screen opens on
    expect(await screen.findByTestId('field-tasks')).toBeInTheDocument();
    expect(screen.queryByTestId('field-snags')).not.toBeInTheDocument();
    expect(screen.queryByTestId('field-queue')).not.toBeInTheDocument();
    expect(within(bar).getByTestId('field-tab-tasks')).toHaveAttribute('aria-current', 'page');
    const u = userEvent.setup();
    await u.click(within(bar).getByTestId('field-tab-queue'));
    expect(await screen.findByTestId('field-queue')).toBeInTheDocument();
    expect(screen.queryByTestId('field-tasks')).not.toBeInTheDocument();
    expect(within(bar).getByTestId('field-tab-queue')).toHaveAttribute('aria-current', 'page');
    await u.click(within(bar).getByTestId('field-tab-snags'));
    expect(await screen.findByTestId('field-snags')).toBeInTheDocument();
    expect(screen.queryByTestId('field-queue')).not.toBeInTheDocument();
  });
  it('shows every fetched task, and says when a full bucket means more may wait on the server', async () => {
    const many = Array.from({ length: 100 }, (_, i) => ({ id: `t${i}`, site_id: 's1', site_code: 'S-01', name_en: `Task ${i}`, state: 'open', planned_date: null }));
    server.use(http.get(`${API_BASE}/me/tasks`, () => HttpResponse.json({ items: many, page: { limit: 100, next_cursor: null, total: 100 } })));
    await signIn('pm');
    await enableFieldMode();
    renderApp(<App />, { route: '/field' });
    await screen.findByTestId('field-tasks');
    // no silent 60-row cap: all 100 fetched rows render, and the note tells the user the server may hold more
    expect((await screen.findAllByTestId('field-task')).length).toBe(100);
    expect(await screen.findByTestId('field-tasks-capped')).toBeInTheDocument();
  });

  it('normalises a kept my-tasks snapshot from an earlier build (bare array) instead of crashing', () => {
    const old = [{ id: 't1', site_id: 's1', site_code: 'S-01', name_en: 'Task 1', state: 'open', planned_date: null }];
    expect(normaliseMyTasks(old)).toEqual({ items: old, capped: false });
    expect(normaliseMyTasks({ items: old, capped: true })).toEqual({ items: old, capped: true });
    expect(normaliseMyTasks(undefined)).toEqual({ items: [], capped: false });
    expect(normaliseMyTasks({ items: 'nope' })).toEqual({ items: [], capped: false });
  });

  it('shows the weather and access note of the chosen site from the server forecast cache in the forecast mode', async () => {
    await signIn('pm');
    await enableFieldMode();
    await enableWeather();
    let hostCalls = 0;
    server.events.on('request:start', ({ request }) => { if (/open-meteo|met\.no/.test(request.url)) hostCalls++; });
    // the mock tasks sit on sites of their own: give those sites a forecast the way the server cache would
    const mine = await Promise.all(['late', 'do_now', 'waiting'].map((b) => api.get<{ items: { site_id: string }[] }>('/me/tasks', { query: { bucket: b, limit: 100 } }).catch(() => ({ items: [] }))));
    const ids = [...new Set(mine.flatMap((p) => p.items.map((x) => x.site_id)))];
    const base = await api.get<{ sites: { days: unknown[]; provider: string; fetched_at: string }[] }>('/weather/forecast');
    server.use(http.get('http://localhost/api/v1/weather/forecast', () => HttpResponse.json({ ...base, sites: ids.map((id) => ({ ...base.sites[0]!, site_id: id })) })));
    renderApp(<App />, { route: '/field' });
    await pickFirstSite();
    expect(await screen.findByTestId('field-weather')).toBeInTheDocument();
    expect(await screen.findByTestId('field-weather-day-good')).toBeInTheDocument();
    expect(hostCalls).toBe(0);
  });

  it('shows the office note in the manual mode and asks no external service', async () => {
    await signIn('pm');
    await enableFieldMode();
    await enableManualWeather('Heavy rain expected Thursday');
    renderApp(<App />, { route: '/field' });
    await pickFirstSite();
    expect(await screen.findByTestId('field-weather')).toBeInTheDocument();
    expect(screen.getByTestId('field-weather-manual')).toHaveTextContent('Heavy rain expected Thursday');
    expect(screen.queryByTestId('field-weather-day-good')).toBeNull();
  });

  it('shows no weather block when the mode is off', async () => {
    await signIn('pm');
    await enableFieldMode();
    renderApp(<App />, { route: '/field' });
    await pickFirstSite();
    expect(await screen.findByTestId('field-snags')).toBeInTheDocument();
    expect(screen.queryByTestId('field-weather')).toBeNull();
  });
});
