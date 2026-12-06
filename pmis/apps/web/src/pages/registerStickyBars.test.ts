import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Static check: the batch bar and the bulk bar stay sticky and sit above the mobile tab bar (h-14 + safe area).
const src = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');

describe('register sticky bars', () => {
  it('batch bar is sticky and offset above the tab bar on mobile', () => {
    const s = src('./Register.tsx');
    expect(s).toContain('data-testid="batch-bar-sticky"');
    expect(s).toMatch(/bar-above-tabbar sticky bottom-2/);
  });
  it('bulk bar uses the same offset', () => {
    expect(src('../components/TableKit.tsx')).toMatch(/bar-above-tabbar sticky bottom-2/);
    expect(src('../styles/index.css')).toContain(':root[data-tabbar] .bar-above-tabbar');
  });
});
