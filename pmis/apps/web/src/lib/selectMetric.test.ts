import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// SL-11, the tracked metric for native selects, like RAW_TABLE_BASELINE for tables: how many hand-written <select> elements the Settings screens still have.
// The number may only go down. Data-driven choices use ui/ChooserSelect (one Chooser); when you move one, lower RAW_SELECT_BASELINE_SETTINGS.
export const RAW_SELECT_BASELINE_SETTINGS = 127; // measured on this branch after batch 1 (130 before)
const walk = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : p.endsWith('.tsx') && !p.endsWith('.test.tsx') ? [p] : []; });

describe('SL-11: native selects in Settings screens (the number only goes down)', () => {
  it('has no more hand-written <select> than the baseline', () => {
    const count = walk('src/pages/settings').reduce((n, p) => n + (readFileSync(p, 'utf8').match(/<select[\s>]/g)?.length ?? 0), 0);
    expect(count).toBeLessThanOrEqual(RAW_SELECT_BASELINE_SETTINGS);
  });
});
