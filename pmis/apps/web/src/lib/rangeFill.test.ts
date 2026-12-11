import { describe, expect, it } from 'vitest';
import { fillColumn, inferSeries, seriesValues } from './rangeFill';

/** C3-2: drag fill handle + sequential fill — the pattern comes from two anchors, never one. */
describe('inferSeries', () => {
  it('numbers: the step is the difference of the two anchors', () => {
    expect(inferSeries(['1', '3'], { code: 'n', field_type: 'number' }, 'en')).toEqual({ kind: 'number', step: 2 });
    expect(inferSeries(['10', '7'], { code: 'n', field_type: 'number' }, 'en')).toEqual({ kind: 'number', step: -3 });
    expect(inferSeries(['5', '5'], { code: 'n', field_type: 'number' }, 'en')).toBeNull();
    expect(inferSeries(['١', '٣'], { code: 'n', field_type: 'number' }, 'ar')).toEqual({ kind: 'number', step: 2 });
  });
  it('dates: a day step, or a month step for the same day of consecutive months', () => {
    expect(inferSeries(['2026-12-01', '2026-12-08'], { code: 'd', field_type: 'date' }, 'en')).toEqual({ kind: 'date', step: 7 });
    expect(inferSeries(['2026-12-15', '2027-01-15'], { code: 'd', field_type: 'date' }, 'en')).toEqual({ kind: 'date', step: 1, monthStep: true });
    expect(inferSeries(['2026-12-01', '2026-12-01'], { code: 'd', field_type: 'date' }, 'en')).toBeNull();
  });
  it('weekdays: English and Arabic names step through the week', () => {
    expect(inferSeries(['Monday', 'Wednesday'], { code: 't', field_type: 'text' }, 'en')).toEqual({ kind: 'weekday', step: 2, startIndex: 2 });
    expect(inferSeries(['الاثنين', 'الأربعاء'], { code: 't', field_type: 'text' }, 'ar')).toEqual({ kind: 'weekday', step: 2, startIndex: 2 });
  });
  it('lists: two consecutive options step through the catalogue and wrap', () => {
    const f = {
      code: 'l',
      field_type: 'list' as const,
      options: [
        { value: 'low', label_en: 'Low', label_ar: 'منخفض' },
        { value: 'med', label_en: 'Medium', label_ar: 'متوسط' },
        { value: 'high', label_en: 'High', label_ar: 'عالٍ' },
      ],
    };
    expect(inferSeries(['Low', 'Medium'], f, 'en')).toEqual({
      kind: 'list',
      step: 1,
      startIndex: 1,
      cycle: ['low', 'med', 'high'],
      cycleLabels: ['Low', 'Medium', 'High'],
    });
  });
  it('one anchor carries no pattern', () => {
    expect(inferSeries(['7'], { code: 'n', field_type: 'number' }, 'en')).toBeNull();
    expect(inferSeries([], { code: 'n', field_type: 'number' }, 'en')).toBeNull();
  });
});

describe('seriesValues / fillColumn', () => {
  it('numbers continue the step; dates continue days and months', () => {
    expect(seriesValues({ kind: 'number', step: 2 }, ['1', '3'], 3, 'en')).toEqual(['5', '7', '9']);
    expect(seriesValues({ kind: 'date', step: 7 }, ['2026-12-01', '2026-12-08'], 2, 'en')).toEqual(['2026-12-15', '2026-12-22']);
    expect(seriesValues({ kind: 'date', step: 1, monthStep: true }, ['2026-12-15', '2027-01-15'], 2, 'en')).toEqual(['2027-02-15', '2027-03-15']);
    expect(seriesValues({ kind: 'weekday', step: 1, startIndex: 4 }, ['Thursday', 'Friday'], 3, 'en')).toEqual(['Saturday', 'Sunday', 'Monday']);
  });
  it('fillColumn copies with one anchor or copy pattern, and infers with series', () => {
    const num = { code: 'n', field_type: 'number' as const };
    expect(fillColumn(['4'], 3, num, 'series', 'en')).toEqual(['4', '4', '4']);
    expect(fillColumn(['1', '2'], 3, num, 'copy', 'en')).toEqual(['1', '1', '1']);
    expect(fillColumn(['1', '2'], 3, num, 'series', 'en')).toEqual(['3', '4', '5']);
    expect(fillColumn(['x', 'y'], 2, { code: 't', field_type: 'text' as const }, 'series', 'en')).toEqual(['x', 'x']);
  });
});
