import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** jsdom has no layout, so these read the source rule: touch screens get 44px targets, and the dashboard filter bar only sticks from the small breakpoint up. */
describe('phone layout rules', () => {
  it('sets 44px touch targets for buttons, fields and tabs on coarse pointers', () => {
    const css = readFileSync('src/styles/index.css', 'utf8');
    expect(css).toMatch(/@media \(pointer: coarse\)\s*\{\s*\.btn, \.input, \[role='tab'\] \{ min-height: 44px; \}/);
  });
  it('does not pin the dashboard filter bar on a phone', () => {
    const src = readFileSync('src/pages/Dashboard.tsx', 'utf8');
    expect(src).toContain('sm:sticky sm:top-14 sm:z-20');
    expect(src).not.toMatch(/"sticky top-14/);
  });
});
