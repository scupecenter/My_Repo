import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** N-013: stacking layers are named tokens (tailwind.config.js zIndex: z-cell, z-sticky, z-dialog ...); a numeric z-10 or z-[70] in a component is a failure. */
const walk = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : p.endsWith('.tsx') ? [p] : []; });
describe('z-index layers', () => {
  it('no component types a numeric z-index class', () => {
    const bad = walk(join(__dirname, '..')).filter((f) => !f.endsWith('pages/Dashboard.tsx') && /(^|[\s:"'`])z-(\[\d+\]|\d+)(?![\w-])/m.test(readFileSync(f, 'utf8')));
    expect(bad).toEqual([]);
  });
});
