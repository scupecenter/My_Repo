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
export type WeatherConflictPolicy = 'provider_wins' | 'keep_last_good' | 'manual';
/** Admin custom field mapping: local WeatherDay field -> admin target name. */
export type WeatherCustomFieldMapping = Partial<Record<
  'date' | 'cond' | 'tmax' | 'tmin' | 'rain_mm' | 'rain_prob' | 'wind_kmh' | 'gust_kmh', string>>;

export interface WeatherGateConfig {
  enabled: boolean;
  provider: Provider;
  days: number;
  refresh_minutes: number;
  rain_mm: number;
  wind_kmh: number;
  heat_c: number;
  field_mapping?: WeatherCustomFieldMapping;
  conflict_policy?: WeatherConflictPolicy;
}

/**
 * Central catalogue (package 1) entry owned by this carrier: Settings
 * tab 7 location_data, Arabic/English, OFF by default, no secret and
 * zero env, pinned official hosts only.
 */
export const WEATHER_CATALOG = [
  { catalogId: 'weather', key: 'weather', provider: 'weather', packageNo: 12,
    tab: 7, tabKey: 'location_data',
    tabLabelEn: 'Location & external data', tabLabelAr: 'الموقع والبيانات الخارجية',
    labelEn: 'Weather (Open-Meteo / MET Norway)', labelAr: 'الطقس',
    defaultEnabled: false, secretFields: [] as string[],
    hosts: ['api.open-meteo.com', 'api.met.no'],
    direction: 'inbound', conflictPolicy: 'keep_last_good',
    fieldMap: [{ source: 'daily.temperature_2m_max', target: 'tmax', required: true },
      { source: 'site_id', target: 'site_id', fk_entity: 'sites' }] },
] as const;
export const weatherCatalogEntry = (key: string) =>
  WEATHER_CATALOG.find((e) => e.key === key) ?? null;

export const WEATHER_DEFAULTS: WeatherGateConfig = {
  enabled: false, provider: 'open_meteo', days: 3,
  refresh_minutes: 180, rain_mm: 10, wind_kmh: 40, heat_c: 42,
  field_mapping: {}, conflict_policy: 'keep_last_good',
};

export const WEATHER_LOCAL_FIELDS = [
  'date', 'cond', 'tmax', 'tmin', 'rain_mm', 'rain_prob', 'wind_kmh', 'gust_kmh',
] as const;

/** Validate the admin custom mapping; a target may never shadow a secret. */
export function validateWeatherFieldMapping(raw: unknown): {
  ok: boolean; mapping: WeatherCustomFieldMapping; errors: string[];
} {
  const errors: string[] = []; const mapping: WeatherCustomFieldMapping = {};
  if (raw === undefined || raw === null) return { ok: true, mapping, errors };
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, mapping, errors: ['field_mapping_not_object'] };
  }
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!(WEATHER_LOCAL_FIELDS as readonly string[]).includes(k)) { errors.push(`unknown_field:${k}`); continue; }
    if (typeof v !== 'string' || !/^[a-z][a-z0-9_]{0,60}$/.test(v)
        || /secret|token|password|api_key/.test(v)) { errors.push(`bad_target:${k}`); continue; }
    mapping[k as keyof WeatherCustomFieldMapping] = v;
  }
  return { ok: errors.length === 0, mapping, errors };
}

/**
 * Apply the admin custom mapping to fetched days: canonical fields stay
 * (every existing consumer keeps working) and each mapped field is also
 * published under the admin-chosen target name.
 */
export function applyWeatherFieldMapping<T extends Record<string, unknown>>(
  days: T[], mapping: WeatherCustomFieldMapping | undefined,
): Record<string, unknown>[] {
  const entries = Object.entries(mapping ?? {});
  if (!entries.length) return days.map((d) => ({ ...d }));
  return days.map((d) => {
    const out: Record<string, unknown> = { ...d };
    for (const [local, target] of entries) if (target && local in d) out[target] = d[local];
    return out;
  });
}

/**
 * Conflict decision for one site row: manual never overwrites a row the
 * other provider wrote (the conflict is logged to the one outbox for an
 * admin), keep_last_good keeps the cached row on a failed fetch, and
 * provider_wins always stores the newest successful fetch.
 */
export function weatherConflictDecision(input: {
  policy: WeatherConflictPolicy; existingProvider: string | null;
  provider: Provider; fetchOk: boolean;
}): { action: 'store' | 'keep' | 'conflict'; reason: string } {
  if (!input.fetchOk) return { action: 'keep', reason: 'failed_fetch_keeps_last_good' };
  if (input.policy === 'manual' && input.existingProvider
      && input.existingProvider !== input.provider) {
    return { action: 'conflict', reason: 'manual_provider_switch' };
  }
  return { action: 'store', reason: input.policy };
}

/** Dedupe / idempotency key of one delivery on the one outbox. */
export function weatherDeliveryKey(siteId: string, provider: Provider, day: string): string {
  return `weather:${siteId}:${provider}:${day}`;
}

export function weatherConfigProblems(cfg: WeatherGateConfig): string[] {
  const problems: string[] = [];
  const whole = (v: number, lo: number, hi: number) =>
    Number.isInteger(v) && v >= lo && v <= hi;
  if (!(cfg.provider in PROVIDER_HOSTS)) problems.push('provider_unknown');
  if (!whole(cfg.days, 1, 7)) problems.push('days_out_of_range');
  if (!whole(cfg.refresh_minutes, 60, 1440)) problems.push('refresh_out_of_range');
  if (!whole(cfg.rain_mm, 1, 500)) problems.push('rain_out_of_range');
  if (!whole(cfg.wind_kmh, 10, 300)) problems.push('wind_out_of_range');
  if (!whole(cfg.heat_c, 20, 60)) problems.push('heat_out_of_range');
  if (cfg.conflict_policy !== undefined
      && !['provider_wins', 'keep_last_good', 'manual'].includes(cfg.conflict_policy)) {
    problems.push('conflict_policy_unknown');
  }
  if (!validateWeatherFieldMapping(cfg.field_mapping).ok) problems.push('field_mapping_invalid');
  return problems;
}

/**
 * Field Mapping (point 6): every local WeatherDay field and the provider
 * field it is read from. The mapping is fixed in code (weather.providers);
 * the admin maps nothing and no custom field can reach the provider.
 */
export const WEATHER_FIELD_MAP = {
  date: { open_meteo: 'daily.time', met_no: 'properties.timeseries[].time (Africa/Tripoli day)' },
  cond: { open_meteo: 'daily.weather_code (WMO)', met_no: 'next_6_hours/next_1_hours summary.symbol_code' },
  tmax: { open_meteo: 'daily.temperature_2m_max', met_no: 'max instant.details.air_temperature' },
  tmin: { open_meteo: 'daily.temperature_2m_min', met_no: 'min instant.details.air_temperature' },
  rain_mm: { open_meteo: 'daily.precipitation_sum', met_no: 'sum next_1_hours/next_6_hours precipitation_amount' },
  rain_prob: { open_meteo: 'daily.precipitation_probability_max', met_no: 'not published (null)' },
  wind_kmh: { open_meteo: 'daily.wind_speed_10m_max', met_no: 'max instant.details.wind_speed (m/s to km/h)' },
  gust_kmh: { open_meteo: 'daily.wind_gusts_10m_max', met_no: 'max instant.details.wind_speed_of_gust (m/s to km/h)' },
} as const;

/**
 * Conflict policy (point 6): the configured provider is the only writer of
 * a site's cache row; switching provider makes every cached row stale
 * (weather_due_json / weather_forecast_json filter on the provider), a
 * failed refresh keeps the last good row with its fetched_at, and the
 * newest successful fetch for the same site replaces the row (one row per
 * site, dedupe by primary key).
 */
export const WEATHER_CONFLICT_POLICY =
  'configured provider wins; provider switch invalidates cache; failed refresh keeps last good row; newest fetch replaces the one row per site';

/** Retry backoff (point 7): 500ms, then 1500ms; Retry-After honoured to 10s. */
export function weatherRetryDelayMs(attempt: number, retryAfterSeconds?: number): number {
  if (retryAfterSeconds !== undefined && Number.isFinite(retryAfterSeconds)) {
    return Math.min(Math.max(retryAfterSeconds, 0) * 1000, 10_000);
  }
  return attempt <= 0 ? 500 : 1500;
}

export function weatherFingerprint(cfg: WeatherGateConfig): string {
  // Canonical form shared with weather_config_fingerprint(jsonb) in
  // migration 999989, so the database gate and the API agree byte for byte.
  const mapping = validateWeatherFieldMapping(cfg.field_mapping).mapping;
  const mappingText = '{' + Object.keys(mapping).sort()
    .map((k) => `"${k}": "${mapping[k as keyof WeatherCustomFieldMapping]}"`).join(', ') + '}';
  return createHash('sha256').update([
    cfg.provider, cfg.days, cfg.refresh_minutes, cfg.rain_mm, cfg.wind_kmh, cfg.heat_c,
    mappingText, cfg.conflict_policy ?? 'keep_last_good',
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
