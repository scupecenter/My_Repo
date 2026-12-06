import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

// The narrow-screen and touch rules added for the mobile work: logical properties only (so Arabic mirrors) and theme tokens only (so dark mode works).
const css = readFileSync(join(__dirname, 'index.css'), 'utf8');
const from = css.indexOf('/* The narrow-screen select-all');
const block = from >= 0 ? css.slice(from) : '';

it('the mobile rules exist', () => {
  expect(block).toContain('.reg-cards');
  expect(block).toContain('tbl-cards');
  expect(block).toContain('pointer: coarse');
});
it('use no physical left/right properties', () => {
  expect(block).not.toMatch(/(margin|padding|border)-(left|right)|\b(left|right)\s*:|text-align:\s*(left|right)/);
});
it('use theme variables for colour; a hex value may appear only as a var() fallback', () => {
  const stripped = block.replace(/var\([^)]*\)/g, '');
  expect(stripped).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  expect(stripped).not.toMatch(/rgba?\(/);
});
