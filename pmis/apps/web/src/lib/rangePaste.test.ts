import { describe, expect, it } from 'vitest';
import { pastedDate, pastedList, pastedNumber, pastedValue } from './rangePaste';

describe('pastedNumber', () => {
  it('reads the plain and the grouped forms', () => {
    expect(pastedNumber('1234.5')).toBe(1234.5);
    expect(pastedNumber('1,234.5')).toBe(1234.5);
    expect(pastedNumber(' 42 ')).toBe(42);
  });
  it('reads the displayed Arabic-Indic form and a trailing percent', () => {
    expect(pastedNumber('١٬٢٣٤٫٥')).toBe(1234.5);
    expect(pastedNumber('45%')).toBe(45);
  });
  it('rejects a text that is no number', () => {
    expect(pastedNumber('abc')).toBeUndefined();
    expect(pastedNumber('')).toBeUndefined();
  });
});

describe('pastedDate', () => {
  it('keeps an ISO day and rejects the rest', () => {
    expect(pastedDate('2026-09-02')).toBe('2026-09-02');
    expect(pastedDate('02/09/2026')).toBeUndefined();
    expect(pastedDate('soon')).toBeUndefined();
  });
});

describe('pastedList', () => {
  const f = { type: 'list', options: [{ value: 'CW', label_en: 'CW', label_ar: 'أعمال مدنية' }, { value: 'Open', label_en: 'Open' }] };
  it('matches the value and the labels', () => {
    expect(pastedList(f, 'CW')).toBe('CW');
    expect(pastedList(f, 'أعمال مدنية')).toBe('CW');
    expect(pastedList(f, 'Open')).toBe('Open');
  });
  it('rejects an unknown option', () => {
    expect(pastedList(f, 'Closed')).toBeUndefined();
  });
  it('keeps the typed text of a list without options or one that accepts another value', () => {
    expect(pastedList({ type: 'list' }, 'Open')).toBe('Open');
    expect(pastedList({ type: 'list', options: [{ value: 'A', label_en: 'A' }], list: { allow_other: true } }, 'Else')).toBe('Else');
    expect(pastedList({ type: 'list' }, '')).toBeUndefined();
  });
});

describe('pastedValue', () => {
  it('routes by the field type and keeps text as it is', () => {
    expect(pastedValue({ type: 'number' }, '1,234')).toBe(1234);
    expect(pastedValue({ type: 'date' }, '2026-09-02')).toBe('2026-09-02');
    expect(pastedValue({ type: 'text' }, 'hello')).toBe('hello');
  });
});
