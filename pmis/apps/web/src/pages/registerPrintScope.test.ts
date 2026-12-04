import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

// A printed register must keep its table: the card layout is for screens only.
it('the register narrow-screen rules are limited to screens', () => {
  const css = readFileSync(join(process.cwd(), 'src/styles/index.css'), 'utf8');
  const all = css.match(/@media[^{]*max-width:\s*767px/g) ?? [];
  expect(all.length).toBeGreaterThan(0);
  for (const m of all) expect(m).toContain('screen and');
});
