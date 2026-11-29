import { describe, expect, it } from 'vitest';
import { accessOf, fetchForecast, parseForecast, POOR_RAIN_CHANCE, POOR_RAIN_MM, POOR_WIND_KMH } from './weather';

// N-078: the access rule of the weather window and the parsing of the source's answer.

describe('weather access rule', () => {
  it('a day is poor at or over the rain, chance or wind limits and good below them', () => {
    expect(accessOf(0, 0, 0)).toBe('good');
    expect(accessOf(POOR_RAIN_MM, 0, 0)).toBe('poor');
    expect(accessOf(POOR_RAIN_MM - 0.1, 0, 0)).toBe('good');
    expect(accessOf(0, POOR_RAIN_CHANCE, 0)).toBe('poor');
    expect(accessOf(0, POOR_RAIN_CHANCE - 1, 0)).toBe('good');
    expect(accessOf(0, 0, POOR_WIND_KMH)).toBe('poor');
    expect(accessOf(0, 0, POOR_WIND_KMH - 1)).toBe('good');
  });
});

describe('forecast parsing', () => {
  it('zips the daily arrays, defaults the missing numbers to zero and drops bad rows', () => {
    const days = parseForecast({
      daily: {
        time: ['2026-11-29', '2026-11-30', '2026-12-01'],
        temperature_2m_max: [24, 22],
        temperature_2m_min: [14, 12, 10],
        precipitation_sum: [0, 7],
        precipitation_probability_max: [10, 80],
        wind_speed_10m_max: [15, 40],
      },
    });
    expect(days).toEqual([
      { date: '2026-11-29', tMax: 24, tMin: 14, rainMm: 0, rainChance: 10, windKmh: 15, access: 'good' },
      { date: '2026-11-30', tMax: 22, tMin: 12, rainMm: 7, rainChance: 80, windKmh: 40, access: 'poor' },
    ]);
    expect(parseForecast(null)).toEqual([]);
    expect(parseForecast({ daily: {} })).toEqual([]);
  });
});

describe('forecast fetch', () => {
  it('asks the configured address with the coordinates, the days and the daily fields', async () => {
    let seen = '';
    const days = await fetchForecast('https://api.open-meteo.com/v1/forecast', 32.9, 13.2, 3, async (url) => {
      seen = String(url);
      return new Response(JSON.stringify({ daily: { time: ['2026-11-29'], temperature_2m_max: [24], temperature_2m_min: [14] } }), { status: 200 });
    });
    const u = new URL(seen);
    expect(u.origin + u.pathname).toBe('https://api.open-meteo.com/v1/forecast');
    expect(u.searchParams.get('latitude')).toBe('32.9');
    expect(u.searchParams.get('longitude')).toBe('13.2');
    expect(u.searchParams.get('forecast_days')).toBe('3');
    expect(u.searchParams.get('daily')).toContain('precipitation_sum');
    expect(days).toHaveLength(1);
    await expect(fetchForecast('https://api.open-meteo.com/v1/forecast', 32.9, 13.2, 3, async () => new Response('x', { status: 503 }))).rejects.toThrow('503');
  });
});
