import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import en from './en.json';
import ar from './ar.json';

// N-103: every presence.* key a screen uses must exist in both locales (a key with a count may be stored as _one / _other, or _zero ... _many in Arabic).
const SRC = join(__dirname, '..');
function files(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) files(p, out);
    else if (/\.tsx?$/.test(n) && !/\.test\./.test(n)) out.push(p);
  }
  return out;
}
const used = new Set<string>();
for (const f of files(SRC)) for (const m of readFileSync(f, 'utf8').matchAll(/['"`]presence\.([a-z_]+)['"`]/g)) used.add(m[1]!);
const has = (loc: Record<string, unknown>, key: string) => {
  const p = (loc.presence ?? {}) as Record<string, unknown>;
  return key in p || Object.keys(p).some((k) => k.startsWith(`${key}_`));
};
describe('presence strings', () => {
  it('finds the keys the components use', () => { expect(used.size).toBeGreaterThan(10); });
  it('has every used presence.* key in English', () => { expect([...used].filter((k) => !has(en, k))).toEqual([]); });
  it('has every used presence.* key in Arabic', () => { expect([...used].filter((k) => !has(ar, k))).toEqual([]); });
});
