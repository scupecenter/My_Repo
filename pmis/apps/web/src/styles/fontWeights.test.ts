import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** N-015: IBM Plex Sans Arabic ships 400/600/700 and IBM Plex Sans is one variable latin file, and the utility weights are mapped onto them. */
describe('IBM Plex weights', () => {
  it('declares 400/600/700 faces and maps medium and semibold onto them', () => {
    const css = readFileSync(join(__dirname, 'fonts.css'), 'utf8');
    const w = new Set([...css.matchAll(/font-weight:(\d+)/g)].map((m) => m[1]));
    expect([...w].sort()).toEqual(['400', '600', '700']);
    const cfg = readFileSync(join(__dirname, 'index.css'), 'utf8');
    // 148: medium is 400 on purpose (no Arabic 500 face), documented at the definition
    expect(cfg).toContain('font-medium is');
    expect(cfg).toMatch(/--font-weight-medium: 400;/);
    expect(cfg).toMatch(/--font-weight-semibold: 600;/);
  });
});
