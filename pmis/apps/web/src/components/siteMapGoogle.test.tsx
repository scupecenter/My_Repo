import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { API_BASE } from '@/api/client';
import { altMockOff, altMockOn, googleMockOff, googleMockOn } from '@/mocks/handlers.settings';
import { mapItem, MAP_MILESTONES, STREAMS } from '@/mocks/sites';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { SiteMap } from './SiteMap';

vi.mock('@/components/EChart', () => ({ EChart: ({ label, testid }: { label: string; testid?: string }) => <div role="img" aria-label={label} data-testid={testid} /> }));

const rows = [1, 2].map((i) => ({ ...mapItem(i), latitude: 32.8 + i / 100, longitude: 13.2, has_coordinates: true, overall_status: 'in_progress' as const, late: false }));
const page = () => {
  server.use(http.get(`${API_BASE}/dashboard/site-map`, () => HttpResponse.json({ as_of: new Date().toISOString(), scope_regions: null, counts: { total: 2, cancelled: 0, with_coordinates: 2, without_coordinates: 0 }, streams: STREAMS, milestones: MAP_MILESTONES, items: rows })));
  return renderApp(<Routes><Route path="/dashboard" element={<SiteMap />} /></Routes>, { route: '/dashboard' });
};
afterEach(() => { googleMockOff(); altMockOff(); });

describe('Site map with the Google provider', () => {
  it('offers nothing of Google while it is off: the outline map stays and no base picker shows', async () => {
    await signIn('pm');
    page();
    expect(await screen.findByTestId('map-chart')).toBeTruthy();
    expect(screen.queryByTestId('map-base-select')).toBeNull();
  });

  it('with Google on, the base picker lists the outline and the Google bases, draws Google tiles through the server, and click-to-pin shows the pin card', async () => {
    await signIn('pm');
    googleMockOn();
    page();
    const pick = await screen.findByTestId('map-base-select');
    expect([...pick.querySelectorAll('option')].map((o) => o.getAttribute('value'))).toEqual(['outline', 'g_road', 'g_sat']);
    await waitFor(() => expect(screen.getAllByTestId('tile')[0]!.getAttribute('src')).toMatch(/\/maps\/google\/tiles\/roadmap\//));
    await userEvent.selectOptions(pick, 'g_sat');
    await waitFor(() => expect(screen.getAllByTestId('tile')[0]!.getAttribute('src')).toMatch(/\/maps\/google\/tiles\/satellite\//));
    expect(screen.getByTestId('tile-attribution')).toHaveTextContent('Google');
    const map = screen.getByTestId('tile-map');
    map.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 520, right: 800, bottom: 520, x: 0, y: 0, toJSON: () => ({}) });
    fireEvent.pointerDown(map, { clientX: 20, clientY: 20 });
    fireEvent.pointerUp(map, { clientX: 20, clientY: 20 });
    expect(await screen.findByTestId('map-pin-info')).toBeTruthy();
    expect(screen.getByTestId('map-pin-streetview')).toBeTruthy();
    await userEvent.selectOptions(pick, 'outline');
    expect(await screen.findByTestId('map-chart')).toBeTruthy();
  });

  it('the local tiles stay beside Google: with both on the picker has the local base too, and the default provider decides the first base', async () => {
    await signIn('pm');
    googleMockOn({ satellite: false });
    server.use(http.get(`${API_BASE}/settings/ui-features`, () => HttpResponse.json({ version: 1, updated_at: null, updated_by: null, sections: { map: { enabled: true, tile_url: '/tiles/{z}/{x}/{y}.png', min_zoom: 0, max_zoom: 11, attribution: 'OSM credit', center_lat: 32.9, center_lon: 13.2, default_zoom: 6, weather_mode: 'off', weather_note_en: '', weather_note_ar: '', route_link_url: '' } } })));
    page();
    const pick = await screen.findByTestId('map-base-select');
    expect([...pick.querySelectorAll('option')].map((o) => o.getAttribute('value'))).toEqual(['outline', 'osm', 'g_road']);
    await waitFor(() => expect(screen.getAllByTestId('tile')[0]!.getAttribute('src')).toMatch(/^\/tiles\//));
    await userEvent.selectOptions(pick, 'g_road');
    await waitFor(() => expect(screen.getAllByTestId('tile')[0]!.getAttribute('src')).toMatch(/maps\/google\/tiles\/roadmap/));
  });
  it('with the alternative provider on, its tiles are the first base through this server, named by the provider name', async () => {
    await signIn('pm');
    altMockOn();
    page();
    const pick = await screen.findByTestId('map-base-select');
    expect([...pick.querySelectorAll('option')].map((o) => o.getAttribute('value'))).toEqual(['outline', 'alt']);
    expect([...pick.querySelectorAll('option')].map((o) => o.textContent)).toContain('Alt Maps');
    await waitFor(() => expect(screen.getAllByTestId('tile')[0]!.getAttribute('src')).toMatch(/\/maps\/alternative\/tiles\/\d+\/\d+\/\d+$/));
    expect(screen.getByTestId('tile-attribution')).toHaveTextContent('Alt Maps');
    const map = screen.getByTestId('tile-map');
    map.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 520, right: 800, bottom: 520, x: 0, y: 0, toJSON: () => ({}) });
    fireEvent.pointerDown(map, { clientX: 20, clientY: 20 });
    fireEvent.pointerUp(map, { clientX: 20, clientY: 20 });
    expect(await screen.findByTestId('map-pin-info')).toBeTruthy();
    await userEvent.click(await screen.findByTestId('map-pin-address-btn'));
    expect(await screen.findByTestId('map-pin-address')).toHaveTextContent('Martyrs Square');
  });
});
