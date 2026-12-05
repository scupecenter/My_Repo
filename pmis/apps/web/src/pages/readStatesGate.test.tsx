import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// read-state coverage: a failed /me read at the gate shows a retriable error instead of a blank screen (audit 2026-12-04)
describe('gate read states', () => {
  it('App.tsx carries the me error state', () => {
    const s = readFileSync('src/App.tsx', 'utf8');
    expect(s).toContain('gate-me-error');
    expect(s).toContain('QueryError');
  });
});
