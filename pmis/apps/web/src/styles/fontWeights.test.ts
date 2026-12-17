import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** N-015: the font files are 400 and 700 only, and the utility weights are mapped onto them. */
describe('Cairo weights', () => {
  it('declares only 400 and 700 faces and maps medium and semibold onto them', () => {
    const css = readFileSync(join(__dirname, 'fonts.css'), 'utf8');
    const w = new Set([...css.matchAll(/font-weight:(\d+)/g)].map((m) => m[1]));
    expect([...w].sort()).toEqual(['400', '700']);
    const cfg = readFileSync(join(__dirname, 'index.css'), 'utf8');
    expect(cfg).toMatch(/--font-weight-medium: 400;/);
    expect(cfg).toMatch(/--font-weight-semibold: 700;/);
  });
});
