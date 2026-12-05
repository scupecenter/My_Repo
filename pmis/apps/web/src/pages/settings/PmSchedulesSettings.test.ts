import { describe, expect, it } from 'vitest';
import en from '@/i18n/en.json';
import ar from '@/i18n/ar.json';
import { dueSchedules, repeatFromRecord, scheduleId, type PmSchedules } from '@/api/pmSchedules';

describe('scheduleId', () => {
  it('makes a short a-z0-9 id from the name and keeps it unique', () => {
    expect(scheduleId('Monthly check!', [])).toBe('monthly-check');
    expect(scheduleId('Monthly check!', ['monthly-check'])).toBe('monthly-check-2');
    expect(scheduleId('فحص', [])).toBe('schedule');
  });
});

describe('dueSchedules', () => {
  const s = { today: '2026-11-27', schedules: [
    { id: 'a-a', register_key: 'x', next_due: '2026-11-27', active: true },
    { id: 'b-b', register_key: 'x', next_due: '2026-11-28' },
    { id: 'c-c', register_key: 'y', next_due: '2026-01-01' },
    { id: 'd-d', register_key: 'x', next_due: '2026-01-01', active: false },
  ] } as unknown as PmSchedules;
  it('keeps the active schedules due today or earlier, of the register asked', () => {
    expect(dueSchedules(s).map((x) => x.id)).toEqual(['a-a', 'c-c']);
    expect(dueSchedules(s, 'x').map((x) => x.id)).toEqual(['a-a']);
    expect(dueSchedules(undefined)).toEqual([]);
  });
});

describe('pm i18n', () => {
  it('has the same keys in English and Arabic', () => {
    const k = (o: unknown) => Object.keys((o as Record<string, Record<string, string>>).pm).sort();
    expect(k(ar)).toEqual(k(en));
  });
});

describe('R2-8 repeatFromRecord', () => {
  const def = { register_key: 'gecol', name_en: 'GECOL', fields: [
    { code: 'note', type: 'text' }, { code: 'qty', type: 'number' }, { code: 'due', type: 'date' }, { code: 'owner', type: 'user' },
    { code: 'calc', type: 'text', read_only: true }, { code: 'empty', type: 'text' }, { code: 'flag', type: 'yes_no' },
  ] };
  const rec = { site_id: 's-1', record_type: null, data: { note: 'Check meter', qty: 3, due: '2026-01-01', owner: 'u1', calc: 'x', empty: '', flag: false } };
  it('copies plain values, not dates, people, read-only or empty fields, and starts monthly from today', () => {
    const r = repeatFromRecord(def, rec, ['repeat-of-gecol'], '2026-11-29', 'Repeat of S1 GECOL');
    expect(r.data).toEqual({ note: 'Check meter', qty: 3, flag: false });
    expect(r).toMatchObject({ register_key: 'gecol', site_id: 's-1', every: 1, unit: 'month', next_due: '2026-11-29', active: true });
    expect(r.id).toBe('repeat-of-s1-gecol');
  });
  it('keeps the id unique and the name within 120 characters', () => {
    const r = repeatFromRecord(def, rec, ['repeat-of-s1-gecol'], '2026-11-29', 'Repeat of S1 GECOL');
    expect(r.id).toBe('repeat-of-s1-gecol-2');
    expect(repeatFromRecord(def, rec, [], '2026-11-29', 'x'.repeat(200)).name_en).toHaveLength(120);
  });
});
