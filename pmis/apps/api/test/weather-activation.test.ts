import { describe, expect, it } from 'vitest';
import {
  WEATHER_DEFAULTS, weatherActivationVerdict, weatherConfigProblems,
  weatherDeletePlan, weatherFingerprint,
} from '../src/weather/weather-activation';
import { PROVIDER_HOSTS } from '../src/weather/weather.providers';
import { createHash } from 'node:crypto';

/** Package 12: Weather strict gate (Open-Meteo / MET Norway, no network). */
describe('weather activation', () => {
  it('defaults OFF on the fixed official hosts', () => {
    expect(WEATHER_DEFAULTS.enabled).toBe(false);
    expect(PROVIDER_HOSTS).toEqual({ open_meteo: 'api.open-meteo.com', met_no: 'api.met.no' });
    expect(weatherConfigProblems(WEATHER_DEFAULTS)).toEqual([]);
  });
  it('refuses out-of-range configuration', () => {
    expect(weatherConfigProblems({ ...WEATHER_DEFAULTS, days: 9 })).toEqual(['days_out_of_range']);
    expect(weatherConfigProblems({ ...WEATHER_DEFAULTS, refresh_minutes: 10 }))
      .toEqual(['refresh_out_of_range']);
  });
  it('locks enabling until a test passes for the exact fingerprint', () => {
    const cfg = { ...WEATHER_DEFAULTS, enabled: true };
    expect(weatherActivationVerdict({ cfg, testedFingerprint: null, testOk: false }).allowed).toBe(false);
    expect(weatherActivationVerdict({
      cfg, testedFingerprint: weatherFingerprint(cfg), testOk: true,
    }).allowed).toBe(true);
    const edited = { ...cfg, provider: 'met_no' as const };
    expect(weatherActivationVerdict({
      cfg: edited, testedFingerprint: weatherFingerprint(cfg), testOk: true,
    }).allowed).toBe(false);
    expect(weatherDeletePlan()).toHaveLength(4);
    // Canonical fingerprint shared with weather_config_fingerprint(jsonb).
    expect(weatherFingerprint(WEATHER_DEFAULTS)).toBe(
      createHash('sha256').update('open_meteo|3|180|10|40|42').digest('hex'));
  });
});
