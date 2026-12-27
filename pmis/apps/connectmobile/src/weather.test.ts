import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  WEATHER_LABELS, loadWeatherForecast, parseWeatherForecast, weatherForecastPath,
} from './weather.js';

test('mobile weather: paginated forecast path, OFF serves no sites', () => {
  assert.equal(
    weatherForecastPath({ siteIds: ['a', 'b'], limit: 50, offset: 100 }),
    '/weather/forecast?site_ids=a%2Cb&limit=50&offset=100');
  assert.equal(weatherForecastPath({}), '/weather/forecast?limit=200&offset=0');
  const off = parseWeatherForecast({
    enabled: false, provider: 'open_meteo', days: 3,
    thresholds: { rain_mm: 10, wind_kmh: 40, heat_c: 42 },
    sites: [{ site_id: 'x', provider: 'open_meteo', fetched_at: '2026-12-27T00:00:00Z', days: [] }],
    total: 1, limit: 200, offset: 0,
  });
  assert.equal(off.enabled, false);
  assert.deepEqual(off.sites, []);
  assert.equal(WEATHER_LABELS.ar.title, 'الطقس');
  assert.equal(WEATHER_LABELS.en.title, 'Weather');
});

test('mobile weather: malformed payloads fail closed', () => {
  const bad = parseWeatherForecast({ enabled: true, sites: 'nope' });
  assert.equal(bad.enabled, false);
  assert.deepEqual(bad.sites, []);
});

test('mobile weather: load goes through the shell transport to the forecast door only', async () => {
  const seen: string[] = [];
  const view = await loadWeatherForecast({
    get: async (path: string) => {
      seen.push(path);
      return {
        enabled: true, provider: 'met_no', days: 3,
        thresholds: { rain_mm: 10, wind_kmh: 40, heat_c: 42 },
        sites: [{ site_id: 'x', provider: 'met_no', fetched_at: '2026-12-27T00:00:00Z', days: [] }],
        total: 1, limit: 50, offset: 0,
      };
    },
  }, { limit: 50 });
  assert.deepEqual(seen, ['/weather/forecast?limit=50&offset=0']);
  assert.equal(view.tab.tab, 7);
  assert.equal(view.labels.ar.title, 'الطقس');
  assert.equal(view.forecast.sites.length, 1);
  assert.match(view.credit.en, /MET Norway/);
});
