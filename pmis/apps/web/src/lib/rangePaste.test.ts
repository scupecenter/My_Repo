import { describe, expect, it } from 'vitest';
import { pastedDate, pastedList, pastedNumber, pastedValue, type PastedField } from './rangePaste';

/** G3-1, must-have م-11: full Arabic paste conversion, ISO-only dates (decision 17). */
describe('pastedNumber (Arabic)', () => {
  it('reads Eastern Arabic digits and separators', () => {
    expect(pastedNumber('١٢٣٤')).toBe(1234);
    expect(pastedNumber('١٬٢٣٤٫٥')).toBe(1234.5);
    expect(pastedNumber('1,234.5')).toBe(1234.5);
  });
  it('reads a trailing percent as a fraction, Western and Arabic signs', () => {
    expect(pastedNumber('12%')).toBe(0.12);
    expect(pastedNumber('١٢٪')).toBe(0.12);
    expect(pastedNumber('50 %')).toBe(0.5);
  });
  it('reads negatives and rejects what is not a number', () => {
    expect(pastedNumber('-42')).toBe(-42);
    expect(pastedNumber('−٧')).toBe(-7);
    expect(pastedNumber('abc')).toBeNull();
    expect(pastedNumber('12.5.3')).toBeNull();
    expect(pastedNumber('')).toBeNull();
  });
});

describe('pastedDate (ISO only)', () => {
  it('accepts a real ISO date', () => {
    expect(pastedDate('2026-12-11')).toBe('2026-12-11');
    expect(pastedDate('2024-02-29')).toBe('2024-02-29');
  });
  it('rejects non-ISO and impossible dates with no guessing', () => {
    expect(pastedDate('11/12/2026')).toBeNull();
    expect(pastedDate('12/11/2026')).toBeNull();
    expect(pastedDate('2026-02-30')).toBeNull();
    expect(pastedDate('2023-02-29')).toBeNull();
    expect(pastedDate('2026-13-01')).toBeNull();
    expect(pastedDate('11 Dec 2026')).toBeNull();
  });
});

describe('pastedList', () => {
  it('matches an option case-insensitively, in Arabic or English', () => {
    const f: PastedField = { code: 'result', field_type: 'list', options: ['Pass', 'ناجح', 'Fail'] };
    expect(pastedList('pass', f)).toBe('Pass');
    expect(pastedList('ناجح', f)).toBe('ناجح');
    expect(pastedList('  FAIL ', f)).toBe('Fail');
    expect(pastedList('Maybe', f)).toBeNull();
  });
  it('a free list takes the text', () => {
    expect(pastedList('anything', { code: 'note', field_type: 'list', options: null })).toBe('anything');
    expect(pastedList('x', { code: 'note', field_type: 'list' })).toBe('x');
  });
  it('C3-2: object options resolve a pasted label to the stored value', () => {
    const f: PastedField = {
      code: 'result',
      field_type: 'list',
      options: [
        { value: 'pass', label_en: 'Pass', label_ar: 'ناجح' },
        { value: 'fail', label_en: 'Fail', label_ar: 'راسب' },
      ],
    };
    expect(pastedList('Pass', f)).toBe('pass');
    expect(pastedList('ناجح', f)).toBe('pass');
    expect(pastedList('FAIL', f)).toBe('fail');
    expect(pastedList('راسب', f)).toBe('fail');
    expect(pastedList('pass', f)).toBe('pass');
    expect(pastedList('Maybe', f)).toBeNull();
    expect(pastedValue('ناجح', f)).toEqual({ ok: true, value: 'pass' });
  });
});

describe('pastedValue', () => {
  it('converts by field type and names the failure', () => {
    expect(pastedValue('hello', { code: 't', field_type: 'text' })).toEqual({ ok: true, value: 'hello' });
    expect(pastedValue('١٢٫٥', { code: 'n', field_type: 'number' })).toEqual({ ok: true, value: 12.5 });
    expect(pastedValue('11/12/2026', { code: 'd', field_type: 'date' })).toEqual({ ok: false, reason: 'date_not_iso', detail: '11/12/2026' });
    expect(pastedValue('Nope', { code: 'l', field_type: 'list', options: ['Yes', 'No'] })).toEqual({ ok: false, reason: 'not_in_list', detail: 'Nope' });
    expect(pastedValue('x', { code: 'u', field_type: 'user' })).toEqual({ ok: false, reason: 'type_not_pasteable', detail: 'x' });
    expect(pastedValue('   ', { code: 't', field_type: 'text' })).toEqual({ ok: false, reason: 'empty', detail: '   ' });
  });
});
