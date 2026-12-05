import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(__dirname, '..');
const walk = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : [p]; });

describe('Text size reaches every text (R2-1)', () => {
  it('the Tailwind sizes are scaled by --fs, and the choice sets it', () => {
    const cfg = readFileSync(join(SRC, '..', 'tailwind.config.js'), 'utf8');
    expect(cfg).toContain('var(--fs, 1)');
    const css = readFileSync(join(SRC, 'styles', 'appearance.css'), 'utf8');
    expect(css).toMatch(/data-ui-font-scale=small\] \{ --fs:/);
    expect(css).toMatch(/data-ui-font-scale=large\] \{ --fs:/);
  });

  it('no screen fixes its text in pixels (use text-3xs, text-2xs or a Tailwind size so the choice applies)', () => {
    const bad = walk(SRC).filter((f) => /\.tsx$/.test(f) && !/\.test\./.test(f) && /text-\[[0-9.]+px\]/.test(readFileSync(f, 'utf8')));
    expect(bad).toEqual([]);
  });
});
