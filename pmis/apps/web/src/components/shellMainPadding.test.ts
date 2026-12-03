import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

it('the main area uses small padding on a phone and the usual padding from md up', () => {
  const s = readFileSync(new URL('./Shell.tsx', import.meta.url), 'utf8');
  expect(s).toContain("p-3 outline-none md:p-6");
});
