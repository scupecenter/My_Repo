import { describe, expect, it } from 'vitest';
import {
  WEATHER_CONFLICT_POLICY, WEATHER_DEFAULTS, WEATHER_FIELD_MAP,
  weatherActivationVerdict, weatherConfigProblems, weatherDeletePlan,
  weatherFingerprint, weatherRetryDelayMs,
} from '../src/weather/weather-activation';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { templateById } from '../src/integrations/framework/activation';
import { connectorTemplate } from '../src/integrations/framework/connector-templates';
import { REPORTS, reportByKey, sourceKindOf } from '../src/reports/report-catalogue';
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
      createHash('sha256').update('open_meteo|3|180|10|40|42|{}|keep_last_good').digest('hex'));
  });
});


/** Package 12 re-audit: catalog, field mapping, retry, report sync, DB gate. */
describe('weather package 12 sync', () => {
  it('is in both unified connector catalogues, no secret, OFF defaults', () => {
    const a = templateById('weather');
    expect(a).not.toBeNull();
    expect(a!.authType).toBe('none');
    expect(a!.secretFields).toEqual([]);
    const c = connectorTemplate('weather');
    expect(c).not.toBeNull();
    expect(c!.auth_type).toBe('none');
    expect(c!.secret_fields).toEqual([]);
    expect(c!.config_defaults).toMatchObject({ enabled: false, provider: 'open_meteo' });
    expect(c).toMatchObject({ catalog_id: 'weather', package_no: 12, tab: 7,
      tab_key: 'location_data', default_enabled: false });
    expect(c!.display_name_ar).toBeTruthy();
    expect(c!.smoke_checks).toContain('connection');
  });
  it('rejects NaN, fractional and unknown-provider configuration', () => {
    expect(weatherConfigProblems({ ...WEATHER_DEFAULTS, refresh_minutes: Number.NaN }))
      .toContain('refresh_out_of_range');
    expect(weatherConfigProblems({ ...WEATHER_DEFAULTS, rain_mm: 10.5 }))
      .toContain('rain_out_of_range');
    expect(weatherConfigProblems({ ...WEATHER_DEFAULTS, provider: 'other' as never }))
      .toContain('provider_unknown');
  });
  it('maps every local day field from both providers with a conflict policy', () => {
    for (const f of ['date', 'cond', 'tmax', 'tmin', 'rain_mm', 'rain_prob', 'wind_kmh', 'gust_kmh']) {
      expect(WEATHER_FIELD_MAP[f as keyof typeof WEATHER_FIELD_MAP].open_meteo).toBeTruthy();
      expect(WEATHER_FIELD_MAP[f as keyof typeof WEATHER_FIELD_MAP].met_no).toBeTruthy();
    }
    expect(WEATHER_CONFLICT_POLICY).toContain('provider');
  });
  it('backs off retries and honours a bounded Retry-After', () => {
    expect(weatherRetryDelayMs(0)).toBe(500);
    expect(weatherRetryDelayMs(1)).toBe(1500);
    expect(weatherRetryDelayMs(0, 2)).toBe(2000);
    expect(weatherRetryDelayMs(0, 3600)).toBe(10000);
  });
  it('is a ready report reading the weather source', () => {
    const r = reportByKey('site_weather_forecast');
    expect(r).toBeDefined();
    expect(sourceKindOf(r!)).toBe('weather');
    expect(r!.title_ar).toBeTruthy();
    expect(REPORTS.filter((x) => x.key === 'site_weather_forecast')).toHaveLength(1);
  });
  it('database gate guards every settings door, mirror byte-identical', () => {
    const mig = readFileSync(join(__dirname, '..', 'prisma', 'migrations',
      '202701021256_weather_test_gate', 'migration.sql'), 'utf8');
    const mirror = readFileSync(join(__dirname, '..', '..', '..', 'db', 'sql',
      '202701021256_weather_test_gate.sql'), 'utf8');
    expect(mirror).toBe(mig);
    expect(mig).toContain('weather_settings_guard');
    expect(mig).toContain('app.weather_test_door');
    expect(mig).toContain('FORCE ROW LEVEL SECURITY');
    expect(mig).toContain('site_weather_site_fk');
    expect(mig).toContain('ON DELETE CASCADE');
    expect(mig).toContain("c ->> 'provider') IS DISTINCT FROM p_provider");
  });
  it('no env, no internal name leaves to the provider, DNS failures retry', () => {
    const svc = readFileSync(join(__dirname, '..', 'src', 'weather', 'weather.service.ts'), 'utf8');
    // Every activation export has a production caller in the service/schema.
    for (const name of ['weatherCatalogEntry', 'WEATHER_DEFAULTS', 'weatherConflictDecision',
      'WEATHER_FIELD_MAP', 'WEATHER_CONFLICT_POLICY', 'weatherActivationVerdict',
      'weatherDeletePlan', 'validateWeatherFieldMapping', 'weather_existing_provider',
      "connectorTemplate(\"weather\")", "templateById(\"weather\")"]) {
      expect(svc).toContain(name);
    }
    const schema = readFileSync(join(__dirname, '..', 'src', 'weather', 'weather.schema.ts'), 'utf8');
    expect(schema).toContain('WEATHER_LOCAL_FIELDS');
    const completion = readFileSync(join(__dirname, '..', 'prisma', 'migrations',
      '202701021255_weather_audit_completion', 'migration.sql'), 'utf8');
    const completionMirror = readFileSync(join(__dirname, '..', '..', '..', 'db', 'sql',
      '202701021255_weather_audit_completion.sql'), 'utf8');
    expect(completionMirror).toBe(completion);
    expect(completion).toContain('weather_existing_provider');
    expect(svc).not.toContain('process.env');
    expect(svc).not.toContain('Sham');
    expect(svc).toContain('host not found');
    expect(svc).toContain('count(*)::int');
  });
});

import {
  WEATHER_CATALOG, applyWeatherFieldMapping, validateWeatherFieldMapping,
  weatherConflictDecision, weatherDeliveryKey,
} from '../src/weather/weather-activation';

describe('weather audit completion (package 12)', () => {
  it('catalogue entry is tab 7, bilingual, OFF, no secret', () => {
    expect(WEATHER_CATALOG[0]).toMatchObject({ tab: 7, tabKey: 'location_data',
      packageNo: 12, defaultEnabled: false, secretFields: [] });
    expect(WEATHER_CATALOG[0].labelAr.length).toBeGreaterThan(0);
  });
  it('custom mapping validates and applies without dropping canonical fields', () => {
    expect(validateWeatherFieldMapping({ tmax: 'max_temp' }).ok).toBe(true);
    expect(validateWeatherFieldMapping({ tmax: 'api_key' }).ok).toBe(false);
    expect(validateWeatherFieldMapping({ nope: 'x' }).ok).toBe(false);
    const out = applyWeatherFieldMapping([{ date: '2026-12-27', tmax: 30 }], { tmax: 'max_temp' });
    expect(out[0]).toMatchObject({ tmax: 30, max_temp: 30 });
  });
  it('conflict policy and dedupe key', () => {
    expect(weatherConflictDecision({ policy: 'manual', existingProvider: 'met_no',
      provider: 'open_meteo', fetchOk: true }).action).toBe('conflict');
    expect(weatherConflictDecision({ policy: 'keep_last_good', existingProvider: 'met_no',
      provider: 'open_meteo', fetchOk: false }).action).toBe('keep');
    expect(weatherDeliveryKey('s1', 'open_meteo', '2026-12-27'))
      .toBe('weather:s1:open_meteo:2026-12-27');
  });
  it('fingerprint changes with mapping and conflict policy', () => {
    const base = { ...WEATHER_DEFAULTS, enabled: true };
    expect(weatherFingerprint({ ...base, field_mapping: { tmax: 'max_temp' } }))
      .not.toBe(weatherFingerprint(base));
    expect(weatherFingerprint({ ...base, conflict_policy: 'manual' }))
      .not.toBe(weatherFingerprint(base));
  });
});
