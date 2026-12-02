import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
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

  it('the weather window (N-078) is off by default; Open-Meteo shows the external-service note and saves with the map section', async () => {
    await signIn('pm');
    const puts: { body: { sections: { map: Record<string, unknown> } } }[] = [];
    server.events.on('request:start', async ({ request }) => { if (request.method === 'PUT' && request.url.endsWith('/settings/ui-features')) puts.push({ body: await request.clone().json() }); });
    page();
    const mode = await screen.findByTestId('maps-weather-mode');
    expect(mode).toHaveValue('off');
    expect(screen.queryByTestId('maps-weather-url')).toBeNull();
    expect(screen.queryByTestId('maps-weather-note-en')).toBeNull();
    const u = userEvent.setup();
    await u.selectOptions(mode, 'open_meteo');
    expect(screen.getByTestId('maps-weather-external')).toBeInTheDocument();
    expect(screen.getByTestId('maps-weather-url')).toHaveValue('https://api.open-meteo.com/v1/forecast');
    expect(screen.getByTestId('maps-weather-days')).toHaveValue(3);
    await u.clear(screen.getByTestId('maps-weather-days'));
    await u.type(screen.getByTestId('maps-weather-days'), '5');
    await u.click(screen.getByTestId('maps-save'));
    const dialog = await screen.findByTestId('maps-dialog');
    await u.type(await screen.findByTestId('maps-dialog-reason'), 'Weather window on');
    await u.click(await screen.findByTestId('maps-dialog-submit'));
    expect(await screen.findByTestId('maps-weather')).toBeTruthy();
    expect(puts.length).toBe(1);
    expect(puts[0]!.body.sections.map).toMatchObject({ weather_mode: 'open_meteo', weather_url: 'https://api.open-meteo.com/v1/forecast', weather_days: 5 });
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
    expect(screen.queryByTestId('maps-weather-url')).toBeNull();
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
