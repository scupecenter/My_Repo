import { describe, expect, it } from 'vitest';
import ar from './ar.json';
import en from './en.json';

/**
 * N-117, CI guard: an Arabic key with no English key is a leftover. Arabic has the extra plural forms (_zero, _two, _few, _many) that English does not
 * need, so a plural key counts as present when English has its base or its _one/_other form. Nothing is deleted by this test: it only reports.
 */
const PLURAL = /_(zero|one|two|few|many|other)$/;
export function flat(o: unknown, p = ''): string[] {
  if (typeof o !== 'object' || o === null) return [];
  return Object.entries(o as Record<string, unknown>).flatMap(([k, v]) => (typeof v === 'object' && v !== null ? flat(v, `${p}${k}.`) : [`${p}${k}`]));
}
export function arOrphans(enTree: unknown, arTree: unknown): string[] {
  const e = new Set(flat(enTree));
  const base = (k: string) => k.replace(PLURAL, '');
  const enBases = new Set([...e].map(base));
  return flat(arTree).filter((k) => {
    if (e.has(k)) return false;
    return !(PLURAL.test(k) && (enBases.has(base(k)) || e.has(base(k))));
  });
}

describe('Arabic keys without an English key', () => {
  it('finds a real leftover and ignores the Arabic plural forms', () => {
    expect(arOrphans({ a: { n_one: 'x', n_other: 'y', t: 'z' } }, { a: { n_one: 'x', n_few: 'f', n_many: 'm', n_two: 't', n_zero: 'o', t: 'z', gone: 'q' } })).toEqual(['a.gone']);
  });
  it('has no leftover in ar.json', () => {
    expect(arOrphans(en, ar)).toEqual([]);
  });
});
