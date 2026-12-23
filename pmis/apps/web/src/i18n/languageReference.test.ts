import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import en from './en.json';
import {
  LANGUAGE_REFERENCE_FINGERPRINT, LANGUAGE_REFERENCE_KEYS,
  LANGUAGE_REFERENCE_PLACEHOLDERS, LANGUAGE_REFERENCE_TOTAL,
} from '../../../api/src/settings/language-reference';

/** The server judges added language packs against this manifest; it must match en.json. */
function flat(tree: Record<string, unknown>, prefix = ''): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(tree)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v !== null && typeof v === 'object') Object.assign(out, flat(v as Record<string, unknown>, key));
    else out[key] = String(v);
  }
  return out;
}

describe('language reference manifest', () => {
  it('matches the built-in English keys, placeholders and fingerprint', () => {
    const reference = flat(en as Record<string, unknown>);
    expect(LANGUAGE_REFERENCE_TOTAL).toBe(Object.keys(reference).length);
    expect([...LANGUAGE_REFERENCE_KEYS].sort()).toEqual(Object.keys(reference).sort());
    for (const [key, value] of Object.entries(reference)) {
      const vars = [...new Set([...value.matchAll(/\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}/g)].map((m) => m[1]))].sort();
      expect(LANGUAGE_REFERENCE_PLACEHOLDERS[key] ?? '').toBe(vars.join(','));
    }
    const sorted = Object.fromEntries(Object.entries(reference).sort(([a], [b]) => (a < b ? -1 : 1)));
    expect(createHash('sha256').update(JSON.stringify(sorted)).digest('hex'))
      .toBe(LANGUAGE_REFERENCE_FINGERPRINT);
  });
});
