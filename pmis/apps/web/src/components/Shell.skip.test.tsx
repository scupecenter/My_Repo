import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const src = readFileSync('src/components/Shell.tsx', 'utf8');

describe('N-069 skip link and announcer', () => {
  it('has a skip link targeting a focusable main landmark', () => {
    expect(src).toContain('href="#main-content"');
    expect(src).toContain('id="main-content" tabIndex={-1}');
  });
  it('announces route changes through a polite live region', () => {
    expect(src).toContain('data-testid="route-announcer"');
    expect(src).toContain('aria-live="polite"');
  });
});
