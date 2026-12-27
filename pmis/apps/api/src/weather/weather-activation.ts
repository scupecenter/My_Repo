import { createHash } from 'node:crypto';
import { PROVIDER_HOSTS, type Provider } from './weather.providers';

/**
 * Package 12 (Weather: Open-Meteo / MET Norway) activation contract.
 * The forecast engine, settings screen (en/ar, OFF by default) and cache
 * already exist; this module adds the strict nine-point gate: fixed
 * official hosts only, no secret and no env, a successful Test Connection
 * for the exact configuration fingerprint before enabling, and the
 * complete-delete plan. Pure functions.
 */
export interface WeatherGateConfig {
  enabled: boolean;
  provider: Provider;
  days: number;
  refresh_minutes: number;
  rain_mm: number;
  wind_kmh: number;
  heat_c: number;
}

export const WEATHER_DEFAULTS: WeatherGateConfig = {
  enabled: false, provider: 'open_meteo', days: 3,
  refresh_minutes: 180, rain_mm: 10, wind_kmh: 40, heat_c: 42,
};

export function weatherConfigProblems(cfg: WeatherGateConfig): string[] {
  const problems: string[] = [];
  if (!(cfg.provider in PROVIDER_HOSTS)) problems.push('provider_unknown');
  if (!Number.isInteger(cfg.days) || cfg.days < 1 || cfg.days > 7) problems.push('days_out_of_range');
  if (cfg.refresh_minutes < 60 || cfg.refresh_minutes > 1440) problems.push('refresh_out_of_range');
  if (cfg.rain_mm < 1 || cfg.rain_mm > 500) problems.push('rain_out_of_range');
  if (cfg.wind_kmh < 10 || cfg.wind_kmh > 300) problems.push('wind_out_of_range');
  if (cfg.heat_c < 20 || cfg.heat_c > 60) problems.push('heat_out_of_range');
  return problems;
}

export function weatherFingerprint(cfg: WeatherGateConfig): string {
  // Canonical form shared with weather_config_fingerprint(jsonb) in
  // migration 999989, so the database gate and the API agree byte for byte.
  return createHash('sha256').update([
    cfg.provider, cfg.days, cfg.refresh_minutes, cfg.rain_mm, cfg.wind_kmh, cfg.heat_c,
  ].join('|')).digest('hex');
}

export function weatherActivationVerdict(input: {
  cfg: WeatherGateConfig; testedFingerprint: string | null; testOk: boolean;
}): { allowed: boolean; reason: string } {
  if (!input.cfg.enabled) return { allowed: true, reason: 'off' };
  const problems = weatherConfigProblems(input.cfg);
  if (problems.length) return { allowed: false, reason: problems[0]! };
  if (!input.testOk || input.testedFingerprint !== weatherFingerprint(input.cfg)) {
    return { allowed: false, reason: 'test_connection_required' };
  }
  return { allowed: true, reason: 'tested' };
}

/** Complete delete (point 5): reset to OFF defaults; cache stops serving. */
export function weatherDeletePlan(): string[] {
  return [
    'reset weather.config to OFF defaults',
    'stop the weather refresh job',
    'forecast door returns enabled=false with no sites',
    'keep historical audit log read-only',
  ];
}
