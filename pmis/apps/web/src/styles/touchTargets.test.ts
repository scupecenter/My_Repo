import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

it('touch screens get 44px targets for buttons, icon buttons and fields', () => {
  const c = readFileSync(join(__dirname, 'index.css'), 'utf8');
  const i = c.indexOf('@media (pointer: coarse)');
  expect(i).toBeGreaterThan(-1);
  const b = c.slice(i);
  expect(b).toContain('.btn { min-height: 2.75rem; }');
  expect(b).toContain('.btn[aria-label] { min-width: 2.75rem; }');
  expect(b).toContain('.input, select.input { min-height: 2.75rem; }');
});
