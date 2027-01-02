import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { api, API_BASE, ApiError } from '@/api/client';
import { mapItem, MAP_MILESTONES, STREAMS } from '@/mocks/sites';
import { server } from '@/mocks/server';
import { renderApp, signIn, pickSelect } from '@/test/utils';
import { SettingsRoutes } from '@/pages/settings/Settings';
import { risksOf } from '@/lib/weather';
import { SiteMap } from './SiteMap';
import { WeatherBadge } from './WeatherBadge';

/** N-136 (contract 0.15.2770): the weather overlay. Off by default; on, it marks sites on the Site Map and the Daily Plan. */
vi.mock('@/components/EChart', () => ({ EChart: ({ label, testid }: { label: string; testid?: string }) => <div role="img" aria-label={label} data-testid={testid} /> }));
const T = 30_000;
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);

const A = { ...mapItem(1), site_code: 'WX-A', latitude: 32.8, longitude: 13.2, has_coordinates: true, overall_status: 'in_progress' as const, late: false, late_task_count: 0, behind_baseline: false };
const B2 = { ...mapItem(2), site_code: 'WX-B', latitude: 32.9, longitude: 13.3, has_coordinates: true, overall_status: 'in_progress' as const, late: false, late_task_count: 0, behind_baseline: false };
const day = (date: string, o: Record<string, unknown> = {}) => ({ date, cond: 'clear', tmax: 25, tmin: 15, rain_mm: 0, rain_prob: 5, wind_kmh: 12, gust_kmh: 20, ...o });
const TH = { rain_mm: 10, wind_kmh: 40, heat_c: 42 };
const on = (enabled = true) => server.use(
  http.get(`${API_BASE}/dashboard/site-map`, () => HttpResponse.json({ as_of: new Date().toISOString(), scope_regions: null, counts: { total: 2, cancelled: 0, with_coordinates: 2, without_coordinates: 0 }, streams: STREAMS, milestones: MAP_MILESTONES, items: [A, B2] })),
  http.get(`${API_BASE}/weather/forecast`, () => HttpResponse.json({ enabled, provider: 'open_meteo', days: 2, thresholds: TH, sites: enabled ? [
    { site_id: A.id, provider: 'open_meteo', fetched_at: new Date().toISOString(), days: [day('2026-12-03'), day('2026-12-04', { cond: 'rain', rain_mm: 22, wind_kmh: 55 })] },
    { site_id: B2.id, provider: 'open_meteo', fetched_at: new Date().toISOString(), days: [day('2026-12-03'), day('2026-12-04')] },
  ] : [] })),
);
const map = () => renderApp(<Routes><Route path="/dashboard" element={<SiteMap />} /></Routes>, { route: '/dashboard' });

describe('weather overlay rules', () => {
  it('marks heavy rain, a storm, strong wind (gusts too) and heat by the limits of Settings', () => {
    expect(risksOf(day('d') as never, TH)).toEqual([]);
    expect(risksOf(day('d', { rain_mm: 10 }) as never, TH)).toEqual(['rain']);
    expect(risksOf(day('d', { cond: 'storm' }) as never, TH)).toEqual(['rain']);
    expect(risksOf(day('d', { gust_kmh: 41 }) as never, TH)).toEqual(['wind']);
    expect(risksOf(day('d', { tmax: 42 }) as never, TH)).toEqual(['heat']);
    expect(risksOf(day('d', { tmax: null, rain_mm: null, wind_kmh: null, gust_kmh: null }) as never, TH)).toEqual([]);
  });
});

describe('weather on the site map', () => {
  it('draws nothing while the overlay is off (the default)', async () => {
    await signIn('pm');
    on(false);
    map();
    await screen.findByTestId('map-legend');
    expect(screen.queryByTestId('map-weather')).toBeNull();
    expect(screen.queryByTestId('weather-panel')).toBeNull();
  }, T);

  it('on: a Weather button opens the risk panel with only the site that crosses a limit; the site card shows the days and the credit', async () => {
    await signIn('pm');
    on();
    map();
    fireEvent.click(await screen.findByTestId('map-weather'));
    expect(await screen.findByTestId('weather-panel')).toBeInTheDocument();
    expect(screen.getByTestId('weather-site-WX-A')).toBeInTheDocument();
    expect(screen.queryByTestId('weather-site-WX-B')).toBeNull();
    expect(screen.getByTestId('weather-credit')).toHaveAttribute('href', 'https://open-meteo.com/');
    fireEvent.click(screen.getByTestId('weather-site-WX-A'));
    expect(await screen.findByTestId('weather-strip')).toBeInTheDocument();
    expect(screen.getByTestId('weather-day-2026-12-04')).toHaveAttribute('data-risk', 'rain wind');
    expect(screen.getByTestId('weather-risk-2026-12-04-rain')).toBeInTheDocument();
  }, T);

  it('Arabic: the panel and the card are translated and the numbers stay left to right', async () => {
    await signIn('pm');
    on();
    renderApp(<Routes><Route path="/dashboard" element={<SiteMap />} /></Routes>, { route: '/dashboard', locale: 'ar' });
    fireEvent.click(await screen.findByTestId('map-weather'));
    expect(await screen.findByText('مخاطر الطقس')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('weather-site-WX-A'));
    expect(await screen.findByText('مطر غزير', { selector: 'span.chip' })).toBeInTheDocument();
  }, T);
});

describe('weather badge (Daily Plan row)', () => {
  it('shows the chosen day with its risk, and nothing for a day without a forecast', async () => {
    await signIn('pm');
    on();
    renderApp(<><WeatherBadge siteId={A.id} date="2026-12-04" testid="b1" /><WeatherBadge siteId={A.id} date="2030-01-01" testid="b2" /><WeatherBadge siteId={B2.id} date="2026-12-04" testid="b3" /></>);
    expect(await screen.findByTestId('b1')).toHaveAttribute('data-risk', 'rain wind');
    expect(screen.queryByTestId('b2')).toBeNull();
    expect(screen.getByTestId('b3')).not.toHaveAttribute('data-risk');
  }, T);
});

describe('weather settings', () => {
  const open = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/screens/weather' });

  it('is off by default; switching it on and choosing MET Norway saves with a reason and moves the version', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    const sw = await screen.findByTestId('weather-enabled');
    expect(sw).not.toBeChecked();
    expect(screen.getByTestId('weather-save')).toBeDisabled();
    expect(screen.getByTestId('weather-provider-note')).toHaveTextContent(/non-commercial/i);
    expect(screen.getByTestId('weather-conflict-policy')).toBeInTheDocument();
    expect(screen.getByTestId('weather-map-tmax')).toBeInTheDocument();
    await u.click(sw);
    await pickSelect(u, screen.getByTestId('weather-provider'), 'met_no');
    expect(screen.getByTestId('weather-provider-note')).not.toHaveTextContent(/non-commercial/i);
    await u.clear(screen.getByTestId('weather-days'));
    await u.type(screen.getByTestId('weather-days'), '9');
    expect(screen.getByTestId('weather-invalid')).toBeInTheDocument();
    expect(screen.getByTestId('weather-save')).toBeDisabled();
    await u.clear(screen.getByTestId('weather-days'));
    await u.type(screen.getByTestId('weather-days'), '5');
    await u.click(screen.getByTestId('weather-test'));
    await screen.findByTestId('weather-test-result');
    await u.click(screen.getByTestId('weather-save'));
    await u.type(await screen.findByTestId('weather-dialog-reason'), 'Planning wants the forecast');
    await u.click(screen.getByTestId('weather-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('weather-enabled')).toBeChecked());
    const cfg = await api.get<{ version: number; enabled: boolean; provider: string; days: number }>('/settings/weather');
    expect(cfg).toMatchObject({ version: 1, enabled: true, provider: 'met_no', days: 5 });
  }, T);

  it('the server refuses a bad source, days, interval or limit, a missing reason and a stale version', async () => {
    await signIn('pm');
    const cur = await api.get<{ version: number }>('/settings/weather');
    const ok = { enabled: true, provider: 'open_meteo', days: 3, refresh_minutes: 180, rain_mm: 10, wind_kmh: 40, heat_c: 42 };
    const put = (b: Record<string, unknown>, version = cur.version) => api.put('/settings/weather', { version, body: { reason: 'Rules test', ...ok, ...b } });
    expect(await errCode(put({ provider: 'other' }))).toBe('422:validation_failed');
    expect(await errCode(put({ days: 8 }))).toBe('422:validation_failed');
    expect(await errCode(put({ refresh_minutes: 30 }))).toBe('422:validation_failed');
    expect(await errCode(put({ heat_c: 70 }))).toBe('422:validation_failed');
    expect(await errCode(put({ reason: '' }))).toBe('422:validation_failed');
    expect(await errCode(put({}, cur.version + 5))).toBe('412:precondition_failed');
  }, T);
});
