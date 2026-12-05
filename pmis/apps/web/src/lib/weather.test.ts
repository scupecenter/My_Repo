import { describe, expect, it } from 'vitest';
import type { WeatherDay } from '@/api/weather';
import { accessOf } from './weather';

// N-078 on the shared weather lib: the access call of the field note comes from the thresholds of the one weather setting.

const TH = { rain_mm: 10, wind_kmh: 40, heat_c: 42 };
const day = (o: Partial<WeatherDay>): WeatherDay => ({ date: '2026-12-02', cond: 'clear', tmax: 24, tmin: 14, rain_mm: 0, rain_prob: 5, wind_kmh: 10, gust_kmh: null, ...o }) as WeatherDay;

describe('access call of the field note', () => {
  it('is poor at or over the rain or wind threshold, or in a storm, and good below', () => {
    expect(accessOf(day({}), TH)).toBe('good');
    expect(accessOf(day({ rain_mm: 10 }), TH)).toBe('poor');
    expect(accessOf(day({ rain_mm: 9.9 }), TH)).toBe('good');
    expect(accessOf(day({ wind_kmh: 40 }), TH)).toBe('poor');
    expect(accessOf(day({ gust_kmh: 55 }), TH)).toBe('poor');
    expect(accessOf(day({ cond: 'storm' }), TH)).toBe('poor');
  });
  it('heat alone does not make access poor', () => {
    expect(accessOf(day({ tmax: 46 }), TH)).toBe('good');
  });
});
