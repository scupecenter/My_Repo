import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

// Print and export: the narrow-screen card layouts must never apply to a printed page (a small paper size can be narrower than 768px).
const css = readFileSync(join(__dirname, 'index.css'), 'utf8');

it('every max-width: 767px rule is limited to screens', () => {
  const all = css.match(/@media[^{]*max-width:\s*767px/g) ?? [];
  expect(all.length).toBeGreaterThan(0);
  for (const m of all) expect(m).toContain('screen and');
});
