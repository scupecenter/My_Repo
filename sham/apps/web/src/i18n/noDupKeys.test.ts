import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * CI guard: no object in en.json or ar.json holds the same key twice. JSON.parse keeps only the last occurrence, so a
 * duplicate silently turns the earlier entry into dead text (main carried five of these until 2026-12-04).
 * A small scanner walks the raw text: it tracks the object stack and the keys seen in each object; strings and escapes
 * are skipped over, so only structural quotes count.
 */
export function dupKeys(src: string): string[] {
  const dups: string[] = [];
  const stack: { obj: boolean; keys: Set<string> }[] = [];
  let i = 0;
  const n = src.length;
  const readString = (): string => {
    let out = '';
    i++; // opening quote
    while (i < n) {
      const c = src[i];
      if (c === '\\') { out += src[i + 1]; i += 2; continue; }
      if (c === '"') { i++; break; }
      out += c; i++;
    }
    return out;
  };
  let expectKey = false;
  while (i < n) {
    const c = src[i];
    if (c === '"') {
      const s = readString();
      if (expectKey && stack[stack.length - 1]?.obj) {
        const top = stack[stack.length - 1].keys;
        if (top.has(s)) dups.push(s);
        top.add(s);
        expectKey = false;
        // skip to the colon
        while (i < n && src[i] !== ':') i++;
      }
      continue;
    }
    if (c === '{') { stack.push({ obj: true, keys: new Set() }); expectKey = true; i++; continue; }
    if (c === '[') { stack.push({ obj: false, keys: new Set() }); expectKey = false; i++; continue; }
    if (c === '}' || c === ']') { stack.pop(); expectKey = false; i++; continue; }
    if (c === ',') { if (stack[stack.length - 1]?.obj) expectKey = true; i++; continue; }
    i++;
  }
  return dups;
}

describe('locale files have no duplicate keys in one object', () => {
  it('finds a duplicate and ignores the same key in different objects', () => {
    expect(dupKeys('{"a":1,"b":{"a":2},"a":3}')).toEqual(['a']);
    expect(dupKeys('{"a":{"x":1},"b":{"x":2}}')).toEqual([]);
    expect(dupKeys('{"a":["x","y"],"a":2}')).toEqual(['a']);
    expect(dupKeys('{"a":["x","x"],"b":1}')).toEqual([]);
    expect(dupKeys('{"a":"he said \\"no,{ }\\"","a":2}')).toEqual(['a']);
  });
  it.each(['en.json', 'ar.json'])('%s has none', (f) => {
    expect(dupKeys(readFileSync(join(__dirname, f), 'utf8'))).toEqual([]);
  });
});
