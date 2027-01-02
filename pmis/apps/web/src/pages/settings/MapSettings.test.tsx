import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { MapSettings } from './MapSettings';

const page = () => renderApp(<Routes><Route path="/x" element={<MapSettings />} /></Routes>, { route: '/x' });

describe('Map settings (0.15.341)', () => {
  it('is off by default and refuses an address on another website', async () => {
    await signIn('pm');
    page();
    const on = await screen.findByTestId('maps-enabled');
    expect(on).not.toBeChecked();
    const url = screen.getByTestId('maps-tile-url');
    await userEvent.type(url, 'https://tile.example.org/{{z}/{{x}/{{y}.png');
    expect(await screen.findByTestId('maps-tile-url-bad')).toBeTruthy();
    expect(screen.getByTestId('maps-save')).toBeDisabled();
    await userEvent.clear(url);
    await userEvent.type(url, '/tiles/{{z}/{{x}/{{y}.png');
    expect(screen.queryByTestId('maps-tile-url-bad')).toBeNull();
    expect(screen.getByTestId('maps-save')).toBeEnabled();
  });

  it('the weather window (N-078) is off by default; the forecast mode shows the overlay note and saves with the map section', async () => {
    await signIn('pm');
    const puts: { body: { sections: { map: Record<string, unknown> } } }[] = [];
    server.events.on('request:start', async ({ request }) => { if (request.method === 'PUT' && request.url.endsWith('/settings/ui-features')) puts.push({ body: await request.clone().json() }); });
    page();
    const mode = await screen.findByTestId('maps-weather-mode');
    expect(mode).toHaveValue('off');
        expect(screen.queryByTestId('maps-weather-note-en')).toBeNull();
    const u = userEvent.setup();
    await u.selectOptions(mode, 'forecast');
    expect(screen.getByTestId('maps-weather-external')).toBeInTheDocument();
    await u.click(screen.getByTestId('maps-save'));
    const dialog = await screen.findByTestId('maps-dialog');
    await u.type(await screen.findByTestId('maps-dialog-reason'), 'Weather window on');
    await u.click(await screen.findByTestId('maps-dialog-submit'));
    expect(await screen.findByTestId('maps-weather')).toBeTruthy();
    expect(puts.length).toBe(1);
    expect(puts[0]!.body.sections.map).toMatchObject({ weather_mode: 'forecast' });
    expect(dialog).toBeTruthy();
  });

  it('the manual mode asks for the office note in English and Arabic (N-078)', async () => {
    await signIn('pm');
    const puts: { body: { sections: { map: Record<string, unknown> } } }[] = [];
    server.events.on('request:start', async ({ request }) => { if (request.method === 'PUT' && request.url.endsWith('/settings/ui-features')) puts.push({ body: await request.clone().json() }); });
    page();
    const mode = await screen.findByTestId('maps-weather-mode');
    const u = userEvent.setup();
    await u.selectOptions(mode, 'manual');
        expect(screen.queryByTestId('maps-weather-external')).toBeNull();
    await u.type(await screen.findByTestId('maps-weather-note-en'), 'Rain expected Thursday');
    await u.type(screen.getByTestId('maps-weather-note-ar'), 'أمطار متوقعة الخميس');
    await u.click(screen.getByTestId('maps-save'));
    await u.type(await screen.findByTestId('maps-dialog-reason'), 'Manual note');
    await u.click(await screen.findByTestId('maps-dialog-submit'));
    expect(puts.length).toBe(1);
    expect(puts[0]!.body.sections.map).toMatchObject({ weather_mode: 'manual', weather_note_en: 'Rain expected Thursday', weather_note_ar: 'أمطار متوقعة الخميس' });
  });

  it('the route planner link: empty is fine, another scheme or no {points} is refused (N-081)', async () => {
    await signIn('pm');
    page();
    const f = await screen.findByTestId('maps-route-link');
    await userEvent.type(f, 'http://maps.example.org/{{points}');
    expect(await screen.findByTestId('maps-route-link-bad')).toBeTruthy();
    await userEvent.clear(f);
    await userEvent.type(f, 'https://maps.example.org/dir/');
    expect(await screen.findByTestId('maps-route-link-bad')).toBeTruthy();
    await userEvent.type(f, '{{points}');
    expect(screen.queryByTestId('maps-route-link-bad')).toBeNull();
  });
});

describe('Coordinates check on the Map settings', () => {
  it('shows how many live sites have coordinates and lists the ones without', async () => {
    await signIn('pm');
    page();
    const box = await screen.findByTestId('coords-check');
    expect(box).toBeTruthy();
    const ok = await screen.findByTestId('coords-ok');
    expect(ok.textContent).toMatch(/\d+/);
    const missing = await screen.findByTestId('coords-missing');
    const n = Number(/\d+/.exec(missing.textContent ?? '')?.[0] ?? '0');
    if (n === 0) expect(screen.getByTestId('coords-all-good')).toBeTruthy();
    else expect(screen.getByTestId('coords-missing-list').querySelectorAll('li').length).toBeGreaterThan(0);
  });
});

describe('Google Maps settings (0.15.9635)', () => {
  const KEY = 'TEST-FAKE-GOOGLE-KEY-00000000000000';

  it('is off by default: self-hosted tiles, no key, and Google cannot be turned on without a key', async () => {
    await signIn('pm');
    page();
    const source = await screen.findByTestId('maps-tile-source');
    expect(source).toHaveValue('self_hosted');
    expect(screen.getByTestId('maps-google-enabled')).not.toBeChecked();
    expect(screen.getByTestId('maps-google-key-status').textContent).toMatch(/No key/);
    expect(screen.queryByTestId('maps-geocode-test')).toBeNull();
    const u = userEvent.setup();
    await u.selectOptions(source, 'google');
    expect(screen.queryByTestId('maps-tile-url')).toBeNull();
    expect(screen.getByTestId('maps-tile-google-note')).toBeTruthy();
    expect(screen.getByTestId('maps-save')).toBeDisabled();
    await u.click(screen.getByTestId('maps-google-enabled'));
    expect(screen.getByTestId('maps-google-needs-key')).toBeTruthy();
    expect(screen.getByTestId('maps-save')).toBeDisabled();
    await u.type(screen.getByTestId('maps-google-key'), 'short');
    expect(screen.getByTestId('maps-google-key-bad')).toBeTruthy();
    expect(screen.getByTestId('maps-save')).toBeDisabled();
    await u.clear(screen.getByTestId('maps-google-key'));
    await u.type(screen.getByTestId('maps-google-key'), KEY);
    expect(screen.queryByTestId('maps-google-key-bad')).toBeNull();
    expect(screen.queryByTestId('maps-google-needs-key')).toBeNull();
    expect(screen.getByTestId('maps-save')).toBeEnabled();
  });

  it('saving Google Maps sends the key first, then the section with the Google keys, and the address lookup returns coordinates', async () => {
    await signIn('pm');
    const keyPuts: { body: Record<string, unknown> }[] = [];
    const puts: { body: { sections: { map: Record<string, unknown> } } }[] = [];
    server.events.on('request:start', async ({ request }) => {
      if (request.method === 'PUT' && request.url.endsWith('/settings/map-google-key')) keyPuts.push({ body: await request.clone().json() });
      if (request.method === 'PUT' && request.url.endsWith('/settings/ui-features')) puts.push({ body: await request.clone().json() });
    });
    page();
    await screen.findByTestId('maps-tile-source');
    const u = userEvent.setup();
    await u.type(screen.getByTestId('maps-google-key'), KEY);
    await u.click(screen.getByTestId('maps-google-enabled'));
    await u.selectOptions(screen.getByTestId('maps-geocoding-provider'), 'google');
    await u.selectOptions(screen.getByTestId('maps-tile-source'), 'google');
    await u.selectOptions(screen.getByTestId('maps-google-layer'), 'satellite');
    await u.click(screen.getByTestId('maps-save'));
    await u.type(await screen.findByTestId('maps-dialog-reason'), 'Google Maps on');
    await u.click(await screen.findByTestId('maps-dialog-submit'));
    expect(await screen.findByTestId('maps-geocode-test')).toBeTruthy();
    expect(keyPuts.length).toBe(1);
    expect(keyPuts[0]!.body).toMatchObject({ key: KEY, reason: 'Google Maps on' });
    expect(keyPuts[0]!.body).not.toHaveProperty('clear', true);
    expect(puts.length).toBe(1);
    expect(puts[0]!.body.sections.map).toMatchObject({ tile_source: 'google', google_enabled: true, google_layer: 'satellite', geocoding_provider: 'google' });
    expect(screen.getByTestId('maps-google-key-status').textContent).toMatch(/stored/);
    await u.type(screen.getByTestId('maps-geocode-address'), 'Tripoli');
    await u.click(screen.getByTestId('maps-geocode-lookup'));
    const result = await screen.findByTestId('maps-geocode-result');
    expect(result.textContent).toMatch(/Tripoli, Libya/);
    expect(result.textContent).toMatch(/32\.9/);
  });

  it('a typed key alone is unsaved work: leaving asks, and Save in the guard writes the key', async () => {
    await signIn('pm');
    const keyPuts: { body: Record<string, unknown>; ifMatch: string | null }[] = [];
    server.events.on('request:start', async ({ request }) => {
      if (request.method === 'PUT' && request.url.endsWith('/settings/map-google-key')) {
        keyPuts.push({ body: await request.clone().json(), ifMatch: request.headers.get('If-Match') });
      }
    });
    renderApp(
      <Routes>
        <Route path="/x" element={<><MapSettings /><Link to="/other" data-testid="leave">leave</Link></>} />
        <Route path="/other" element={<p data-testid="other">other</p>} />
      </Routes>,
      { route: '/x' },
    );
    await screen.findByTestId('maps-tile-source');
    const u = userEvent.setup();
    await u.type(screen.getByTestId('maps-google-key'), KEY);
    await u.click(screen.getByTestId('leave'));
    expect(await screen.findByTestId('unsaved-dialog')).toBeInTheDocument();
    expect(screen.queryByTestId('other')).toBeNull();
    await u.type(screen.getByTestId('unsaved-reason'), 'Key from the guard');
    await u.click(screen.getByTestId('unsaved-save'));
    expect(await screen.findByTestId('other')).toBeInTheDocument();
    expect(keyPuts.length).toBe(1);
    expect(keyPuts[0]!.body).toMatchObject({ key: KEY, reason: 'Key from the guard' });
    expect(keyPuts[0]!.ifMatch).toMatch(/^"\d+"$/);
  });

  it('clearing and a new key can never combine: each disables the other, nothing is silently dropped', async () => {
    await signIn('pm');
    page();
    await screen.findByTestId('maps-tile-source');
    const u = userEvent.setup();
    // Make sure a key is stored, so the clear choice exists.
    if (!screen.queryByTestId('maps-google-key-clear')) {
      await u.type(screen.getByTestId('maps-google-key'), KEY);
      await u.click(screen.getByTestId('maps-save'));
      await u.type(await screen.findByTestId('maps-dialog-reason'), 'Store a key');
      await u.click(await screen.findByTestId('maps-dialog-submit'));
      await screen.findByTestId('maps-google-key-clear');
    }
    const clear = screen.getByTestId('maps-google-key-clear');
    const input = screen.getByTestId('maps-google-key');
    await u.type(input, KEY);
    expect(clear).toBeDisabled();
    expect(clear).not.toBeChecked();
    await u.clear(input);
    expect(clear).toBeEnabled();
    await u.click(clear);
    expect(clear).toBeChecked();
    expect(input).toBeDisabled();
    expect(input).toHaveValue('');
    await u.click(clear);
    expect(input).toBeEnabled();
  });
});
