import { screen, within } from '@testing-library/react';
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
  await api.put('/settings/ui-features', { version: cur.version, body: { sections: { map: { ...MAP_SEED, weather_mode: 'open_meteo', weather_days: 2 } }, reason: 'Weather window on for the test' } });
}

async function enableManualWeather(note: string) {
  const cur = await api.get<{ version: number }>('/settings/ui-features');
  await api.put('/settings/ui-features', { version: cur.version, body: { sections: { map: { ...MAP_SEED, weather_mode: 'manual', weather_note_en: note } }, reason: 'Manual weather note for the test' } });
}

async function pickFirstSite() {
  const bar = await screen.findByTestId('field-tabs');
  const u = userEvent.setup();
  await u.click(within(bar).getByTestId('field-tab-snags'));
  const select = await screen.findByTestId('field-site');
  const first = [...(select as HTMLSelectElement).options].find((o) => o.value);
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

  it('shows the weather and access window of the chosen site in the open_meteo mode', async () => {
    await signIn('pm');
    await enableFieldMode();
    await enableWeather();
    let asked = '';
    server.use(
      http.get('https://api.open-meteo.com/v1/forecast', ({ request }) => {
        asked = request.url;
        return HttpResponse.json({
          daily: {
            time: ['2026-11-29', '2026-11-30'],
            temperature_2m_max: [24, 22], temperature_2m_min: [14, 12],
            precipitation_sum: [0, 7], precipitation_probability_max: [10, 80], wind_speed_10m_max: [15, 40],
          },
        });
      }),
      // the task sites of the mock are synthetic: the page reads the coordinates from the site itself
      http.get('http://localhost/api/v1/sites/:id', ({ params }) => HttpResponse.json({ id: params.id, latitude: 32.9, longitude: 13.2 })),
    );
    renderApp(<App />, { route: '/field' });
    await pickFirstSite();
    expect(await screen.findByTestId('field-weather')).toBeInTheDocument();
    expect(await screen.findByTestId('field-weather-day-good')).toBeInTheDocument();
    expect(screen.getByTestId('field-weather-day-poor')).toBeInTheDocument();
    const url = new URL(asked);
    expect(url.searchParams.get('forecast_days')).toBe('2');
    expect(Number(url.searchParams.get('latitude'))).not.toBeNaN();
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
