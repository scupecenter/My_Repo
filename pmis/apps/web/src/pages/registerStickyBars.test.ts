import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Static check: the batch bar and the bulk bar stay sticky and sit above the mobile tab bar (h-14 + safe area).
const src = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');

describe('register sticky bars', () => {
  it('batch bar is sticky and offset above the tab bar on mobile', () => {
    const s = src('./Register.tsx');
    expect(s).toContain('data-testid="batch-bar-sticky"');
    expect(s).toMatch(/sticky bottom-\[calc\(4rem\+env\(safe-area-inset-bottom\)\)\][^"]*md:bottom-2/);
  });
  it('bulk bar uses the same offset', () => {
    expect(src('../components/TableKit.tsx')).toMatch(/sticky bottom-\[calc\(4rem\+env\(safe-area-inset-bottom\)\)\][^"]*md:bottom-2/);
  });
  it('a11y: focus moves into the sticky batch bar on open and back to the start button on exit', () => {
    const s = src('./Register.tsx');
    expect(s).toContain('batchBarRef.current?.focus()');
    expect(s).toContain('batchStartRef.current?.focus()');
    expect(s).toContain('tabIndex={-1}');
  });
  it('a11y: save problems are announced', () => {
    expect(src('../components/BatchEditBar.tsx')).toContain('data-testid="batch-problems" role="alert"');
  });
});
