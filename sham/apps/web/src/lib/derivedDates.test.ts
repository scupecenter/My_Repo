import { describe, expect, it } from 'vitest';
import { addDays, addMonths, DERIVED_OFF, derive, resolveTokens } from './derivedDates';

const ON = { ...DERIVED_OFF, warranty_end: true, equipment_next_due: true, template_tokens: true };

describe('item 14: derived dates', () => {
  it('adds months and clamps to the month end', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2028-01-31', 1)).toBe('2028-02-29');
    expect(addMonths('2026-12-15', 24)).toBe('2028-12-15');
    expect(addMonths('nope', 1)).toBeNull();
    expect(addMonths('2026-02-30', 1)).toBeNull();
  });
  it('adds days across a month', () => { expect(addDays('2026-12-28', 7)).toBe('2027-01-04'); expect(addDays('2026-12-28', -28)).toBe('2026-11-30'); });
  it('derives the warranty end and the next calibration only when switched on', () => {
    expect(derive('warranty_dlp', { start_date: '2026-06-01', months: 12 }, DERIVED_OFF)).toEqual([]);
    expect(derive('warranty_dlp', { start_date: '2026-06-01', months: 12 }, ON)).toEqual([{ target: 'end_date', value: '2027-06-01', from: ['start_date', 'months'] }]);
    expect(derive('warranty_dlp', { start_date: '2026-06-01', months: '' }, ON)).toEqual([]);
    expect(derive('tools_equipment', { last_checked_date: '2026-03-10' }, { ...ON, equipment_interval_months: 6 })[0]?.value).toBe('2026-09-10');
    expect(derive('procurement', { start_date: '2026-06-01', months: 12 }, ON)).toEqual([]);
  });
  it('resolves only exact tokens', () => {
    const c = { today: '2026-12-01', me: 'u1' };
    expect(resolveTokens({ a: '{{today+7}}', b: '{{today}}', c: '{{me}}', d: 'x {{today}}', e: '{{today+x}}', f: 3 }, c)).toEqual({ a: '2026-12-08', b: '2026-12-01', c: 'u1', d: 'x {{today}}', e: '{{today+x}}', f: 3 });
  });
});
