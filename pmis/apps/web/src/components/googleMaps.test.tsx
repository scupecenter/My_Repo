import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import '@/i18n';
import { MAP_SEED } from '@/api/mapSettings';
import { altMock, altMockOff, altMockOn, googleMock, googleMockOff, googleMockOn } from '@/mocks/handlers.settings';
import { server } from '@/mocks/server';
import { decodePolyline, googleTileTemplate, streetViewUrl, usagePercent } from '@/lib/googleMaps';
import { fromScreen, toScreen } from '@/lib/tileMap';
import { MapSettings } from '@/pages/settings/MapSettings';
import { renderApp, signIn } from '@/test/utils';
import { MapPinInfo } from './MapPinInfo';
import { PlaceSearch } from './PlaceSearch';
import { TileMap } from './TileMap';

afterEach(() => { googleMockOff(); altMockOff(); });

describe('Google Maps helpers (MAPS-GOOGLE-PROVIDER)', () => {
  it('decodes a polyline, builds a Street View link without a key, a same-server tile path, and a bounded usage percent', () => {
    expect(decodePolyline('_p~iF~ps|U_ulLnnqC')).toEqual([{ lat: 38.5, lon: -120.2 }, { lat: 40.7, lon: -120.95 }]);
    expect(decodePolyline('')).toEqual([]);
    expect(decodePolyline('~')).toEqual([]);
    expect(streetViewUrl({ lat: 32.8872, lon: 13.1913 })).toBe('https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=32.887200,13.191300');
    expect(streetViewUrl({ lat: 1, lon: 2 })).not.toMatch(/key=/);
    expect(googleTileTemplate('satellite')).toMatch(/\/api\/v1\/maps\/google\/tiles\/satellite\/\{z\}\/\{x\}\/\{y\}$/);
    expect(usagePercent(50, 200)).toBe(25);
    expect(usagePercent(500, 200)).toBe(100);
    expect(usagePercent(5, 0)).toBe(0);
  });

  it('turns a screen point back into the place under it', () => {
    const view = { lat: 32.9, lon: 13.2, zoom: 8 }, size = { width: 800, height: 520 };
    const s = toScreen(32.5, 13.6, view, size);
    const p = fromScreen(s.x, s.y, view, size);
    expect(p.lat).toBeCloseTo(32.5, 4);
    expect(p.lon).toBeCloseTo(13.6, 4);
  });
});

describe('Google Maps settings', () => {
  const page = () => renderApp(<Routes><Route path="/x" element={<MapSettings />} /></Routes>, { route: '/x' });

  it('is off by default (nothing else shows), and turning it on shows features, budget, usage, pricing and the key note', async () => {
    await signIn('pm');
    page();
    const on = await screen.findByTestId('google-enabled');
    expect(on).not.toBeChecked();
    expect(screen.queryByTestId('google-features')).toBeNull();
    expect(screen.getByTestId('maps-enabled')).toBeTruthy(); // the local tiles setting is still there
    await userEvent.click(on);
    expect(await screen.findByTestId('google-features')).toBeTruthy();
    for (const f of ['geocoding', 'places', 'routing', 'road_tiles', 'satellite', 'street_view', 'click_pin']) expect(screen.getByTestId(`google-f-${f}`)).toBeChecked();
    expect(screen.getByTestId('google-pricing')).toHaveTextContent('10,000');
    expect(screen.getByTestId('google-tier-note')).toHaveTextContent(/free monthly calls/i);
    expect(await screen.findByTestId('google-key-status')).toHaveTextContent(/No key on the server/);
    expect(screen.getByTestId('google-usage')).toBeTruthy();
    expect(document.body.innerHTML).not.toMatch(/AIza/);
  });

  it('refuses a bad cap or percent and saves the block with the map section', async () => {
    await signIn('pm');
    const puts: { body: { sections: { map: { google: Record<string, unknown> } } } }[] = [];
    server.events.on('request:start', async ({ request }) => { if (request.method === 'PUT' && request.url.endsWith('/settings/ui-features')) puts.push({ body: await request.clone().json() }); });
    page();
    await userEvent.click(await screen.findByTestId('google-enabled'));
    const pct = await screen.findByTestId('google-alert_percent');
    await userEvent.clear(pct);
    await userEvent.type(pct, '0');
    expect(screen.getByTestId('maps-save')).toBeDisabled();
    await userEvent.clear(pct);
    await userEvent.type(pct, '90');
    await userEvent.click(screen.getByTestId('google-f-satellite'));
    await userEvent.selectOptions(screen.getByTestId('google-tier'), 'paid');
    expect(screen.getByTestId('google-tier-note')).toHaveTextContent(/billed by the provider/i);
    expect(screen.getByTestId('maps-save')).toBeEnabled();
    await userEvent.click(screen.getByTestId('maps-save'));
    await userEvent.type(await screen.findByTestId('maps-dialog-reason'), 'Turn Google Maps on');
    await userEvent.click(screen.getByTestId('maps-dialog-submit'));
    await waitFor(() => expect(puts.length).toBe(1));
    expect(puts[0]!.body.sections.map.google).toMatchObject({ enabled: true, satellite: false, tier: 'paid', alert_percent: 90, default_provider: 'osm' });
  });
});

describe('Google Maps on the map screens', () => {
  it('click-to-pin hands the point to onPick, draws the pin and the road line', () => {
    const picks: { lat: number; lon: number }[] = [];
    const { rerender } = render(<TileMap marks={[]} cfg={{ ...MAP_SEED, enabled: true, tile_url: googleTileTemplate('roadmap'), attribution: 'Map data (c) Google' }} height={400} label="map" resetKey={0} tip={() => ''} onOpen={() => undefined}
      onPick={(p) => picks.push(p)} />);
    const map = screen.getByTestId('tile-map');
    map.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 520, right: 800, bottom: 520, x: 0, y: 0, toJSON: () => ({}) });
    fireEvent.pointerDown(map, { clientX: 400, clientY: 260 });
    fireEvent.pointerUp(map, { clientX: 400, clientY: 260 });
    expect(picks).toHaveLength(1);
    expect(picks[0]!.lat).toBeGreaterThan(-90);
    for (const i of screen.getAllByTestId('tile')) expect(i.getAttribute('src')).toMatch(/\/maps\/google\/tiles\/roadmap\/\d+\/\d+\/\d+$/);
    expect(screen.getByText('Map data (c) Google')).toBeTruthy();
    fireEvent.pointerDown(map, { clientX: 100, clientY: 100 });
    fireEvent.pointerMove(map, { clientX: 160, clientY: 150 });
    fireEvent.pointerUp(map, { clientX: 160, clientY: 150 });
    expect(picks).toHaveLength(1); // a drag is not a click
    rerender(<TileMap marks={[]} cfg={{ ...MAP_SEED, enabled: true, tile_url: googleTileTemplate('roadmap') }} height={400} label="map" resetKey={0} tip={() => ''} onOpen={() => undefined}
      picked={picks[0]!} line={[{ lat: 32.9, lon: 13.2 }, { lat: 32.8, lon: 13.1 }]} />);
    expect(screen.getByTestId('tile-picked')).toBeTruthy();
    expect(screen.getByTestId('tile-route-line')).toBeTruthy();
  });

  it('the pin card shows the point, the Street View link and an address on request', async () => {
    await signIn('pm');
    googleMockOn();
    renderApp(<Routes><Route path="/x" element={<MapPinInfo pin={{ lat: 32.8872, lon: 13.1913 }} onClose={() => undefined} />} /></Routes>, { route: '/x' });
    expect(screen.getByTestId('map-pin-coords')).toHaveTextContent('32.887200, 13.191300');
    expect(await screen.findByTestId('map-pin-streetview')).toHaveAttribute('href', expect.stringContaining('map_action=pano'));
    await userEvent.click(await screen.findByTestId('map-pin-address-btn'));
    expect(await screen.findByTestId('map-pin-address')).toHaveTextContent('Martyrs Square');
  });

  it('place search is hidden while Google is off; when on it suggests, reads the place and hands back the point', async () => {
    await signIn('pm');
    const found: { lat: number; lon: number; label: string }[] = [];
    const ui = <Routes><Route path="/x" element={<PlaceSearch onFound={(p) => found.push(p)} />} /></Routes>;
    const first = renderApp(ui, { route: '/x' });
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId('place-search')).toBeNull();
    first.unmount();
    googleMockOn();
    renderApp(ui, { route: '/x' });
    await userEvent.type(await screen.findByTestId('place-search-input'), 'tripoli tower');
    await userEvent.click(await screen.findByTestId('place-search-opt', undefined, { timeout: 3000 }));
    await waitFor(() => expect(found).toHaveLength(1));
    expect(found[0]).toMatchObject({ lat: 32.9, lon: 13.2 });
    expect(googleMock.calls.some((c) => c.includes('/places/ChIJmockplace1'))).toBe(true);
  });
});

describe('Google road route in the route planner', () => {
  it('shows the road distance and time and draws nothing while the feature is off', async () => {
    await signIn('pm');
    const { RoutePlanner } = await import('./RoutePlanner');
    const stops = [1, 2].map((i) => ({ id: `s${i}`, site_code: `S${i}`, name: `Site ${i}`, name_ar: null, region_id: 1, latitude: 32.8 + i / 10, longitude: 13.2 }));
    const lines: unknown[][] = [];
    const ui = <Routes><Route path="/x" element={<RoutePlanner stops={stops} onChange={() => undefined} regionName={() => 'R'} onLine={(l) => lines.push(l)} />} /></Routes>;
    const off = renderApp(ui, { route: '/x' });
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId('google-route-run')).toBeNull();
    off.unmount();
    googleMockOn();
    renderApp(ui, { route: '/x' });
    await userEvent.click(await screen.findByTestId('google-route-run'));
    expect(await screen.findByTestId('google-route-result')).toHaveTextContent('By road 12.4 km, about 16 min');
    await waitFor(() => expect(lines.some((l) => l.length === 2)).toBe(true));
  });
});

describe('Alternative maps provider consumption (migration 9994)', () => {
  it('place search uses the alternative provider while Google is off, and hands back the point', async () => {
    await signIn('pm');
    altMockOn();
    const found: { lat: number; lon: number; label: string }[] = [];
    renderApp(<Routes><Route path="/x" element={<PlaceSearch onFound={(p) => found.push(p)} />} /></Routes>, { route: '/x' });
    await userEvent.type(await screen.findByTestId('place-search-input'), 'tripoli tower');
    expect(await screen.findByTestId('place-search-provider')).toHaveTextContent('Alt Maps');
    await userEvent.click(await screen.findByTestId('place-search-opt', undefined, { timeout: 3000 }));
    await waitFor(() => expect(found).toHaveLength(1));
    expect(found[0]).toMatchObject({ lat: 32.9, lon: 13.2 });
    expect(altMock.calls.some((c) => c.includes('/maps/alternative/places/N123'))).toBe(true);
    expect(googleMock.calls).toHaveLength(0);
  });

  it('the route planner draws the alternative overview geometry as the road line', async () => {
    await signIn('pm');
    altMockOn();
    const { RoutePlanner } = await import('./RoutePlanner');
    const stops = [1, 2].map((i) => ({ id: `s${i}`, site_code: `S${i}`, name: `Site ${i}`, name_ar: null, region_id: 1, latitude: 32.8 + i / 10, longitude: 13.2 }));
    const lines: { lat: number; lon: number }[][] = [];
    renderApp(<Routes><Route path="/x" element={<RoutePlanner stops={stops} onChange={() => undefined} regionName={() => 'R'} onLine={(l) => lines.push(l)} />} /></Routes>, { route: '/x' });
    await userEvent.click(await screen.findByTestId('google-route-run'));
    expect(await screen.findByTestId('google-route-result')).toHaveTextContent('By road 12.4 km, about 16 min');
    expect(screen.getByTestId('google-route-provider')).toHaveTextContent('Alt Maps');
    await waitFor(() => expect(lines.some((l) => l.length === 3)).toBe(true));
    expect(altMock.calls.some((c) => c.endsWith('/maps/alternative/route'))).toBe(true);
  });

  it('the provider name is editable with spaces, and the test reports every configured service', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/x" element={<MapSettings />} /></Routes>, { route: '/x' });
    const name = await screen.findByTestId('maps-alt-name');
    await userEvent.type(name, 'My Provider Name');
    expect(name).toHaveValue('My Provider Name');
    await userEvent.type(screen.getByTestId('maps-alt-route-url'), 'https://router.example.com');
    await userEvent.type(screen.getByTestId('maps-alt-tile-url'), 'https://tiles.example.com/{{z}}/{{x}}/{{y}}.png');
    await userEvent.click(screen.getByTestId('maps-alt-test'));
    expect(await screen.findByTestId('maps-alt-test-routes')).toHaveTextContent(/Routes: Connected/);
    expect(screen.getByTestId('maps-alt-test-tiles')).toHaveTextContent(/Tiles: Connected/);
    expect(screen.queryByTestId('maps-alt-test-geocoding')).toBeNull();
  });
});
