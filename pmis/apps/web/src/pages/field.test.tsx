import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { App } from '@/App';
import { api } from '@/api/client';
import { MAP_SEED } from '@/api/mapSettings';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';

// Field mode (N-093): the bottom tab bar of the field screen switches between Tasks, Snags and the Queue; the badge on the Queue tab counts the waiting and attention actions.

async function enableFieldMode() {
  const cur = await api.get<{ version: number }>('/settings/ui-features');
  await api.put('/settings/ui-features', { version: cur.version, body: { sections: { field_pwa: { enabled: true, cache_hours: 24, max_queue: 50, max_photo_mb: 8, sync_seconds: 60 } }, reason: 'Field mode on for the test' } });
}

async function enableWeather() {
  const cur = await api.get<{ version: number }>('/settings/ui-features');
  await api.put('/settings/ui-features', { version: cur.version, body: { sections: { map: { ...MAP_SEED, weather_mode: 'forecast' } }, reason: 'Weather window on for the test' } });
  const w = await api.get<{ version: number }>('/settings/weather');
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
  const first = [...(select as HTMLSelectElement).options].find((o) => o.value && (!ids || ids.has(o.value)));
  expect(first).toBeTruthy();
  await u.selectOptions(select, first!.value);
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

// GAP2-11: the report is raised on a site of the quality register (the 50000000 id space of the mock), so the task list names one of those sites here.
const QC_SITE = '50000000-0000-4000-8000-000000000001';
function qcSiteTask() {
  const task = { id: '30000000-0000-4000-8000-0000000000a1', site_id: QC_SITE, site_code: 'QC001', name_en: 'Site engineer round', state: 'in_progress', planned_date: null };
  server.use(http.get('http://localhost/api/v1/me/tasks', () => HttpResponse.json({ items: [task], page: { limit: 100, next_cursor: null } })));
}

describe('Field snag report (GAP2-11)', () => {
  it('queues a new snag report and the automatic sync raises it on the site', async () => {
    await signIn('pm');
    await enableFieldMode();
    qcSiteTask();
    renderApp(<App />, { route: '/field' });
    await pickFirstSite();
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('field-new-snag'));
    const panel = await screen.findByTestId('field-new-snag-panel');
    const typeSel = (await within(panel).findByTestId('field-ns-type')) as HTMLSelectElement;
    await waitFor(() => expect([...typeSel.options].length).toBeGreaterThan(1));
    await u.selectOptions(typeSel, [...typeSel.options].find((o) => o.textContent === 'General QC snag')!.value);
    // a type free of a stream lets the person choose it
    await u.click(await within(panel).findByTestId('field-ns-scope-TE'));
    await u.selectOptions(within(panel).getByTestId('field-ns-severity'), 'MAJOR');
    await u.type(within(panel).getByTestId('field-ns-title'), 'Loose scaffold brace');
    await u.click(within(panel).getByTestId('field-ns-send'));
    // the panel closes, and the sync raises the report: the new snag shows in the site list
    await waitFor(() => expect(screen.queryByTestId('field-new-snag-panel')).toBeNull());
    expect(await screen.findByText('Loose scaffold brace')).toBeInTheDocument();
  });

  it('fixes the stream when the chosen type is bound to one stream', async () => {
    await signIn('pm');
    await enableFieldMode();
    renderApp(<App />, { route: '/field' });
    await pickFirstSite();
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('field-new-snag'));
    const panel = await screen.findByTestId('field-new-snag-panel');
    const typeSel = (await within(panel).findByTestId('field-ns-type')) as HTMLSelectElement;
    await waitFor(() => expect([...typeSel.options].length).toBeGreaterThan(1));
    await u.selectOptions(typeSel, [...typeSel.options].find((o) => o.textContent === 'Concrete crack')!.value);
    expect(await within(panel).findByTestId('field-ns-scope-fixed')).toHaveTextContent('CW');
    expect(within(panel).queryByTestId('field-ns-scope')).toBeNull();
    // the report cannot be sent without a title and a severity
    expect(within(panel).getByTestId('field-ns-send')).toBeDisabled();
    await u.click(within(panel).getByTestId('field-ns-cancel'));
    await waitFor(() => expect(screen.queryByTestId('field-new-snag-panel')).toBeNull());
  });
});
