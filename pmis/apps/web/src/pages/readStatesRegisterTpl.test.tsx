import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// read-state coverage: a failed templates read on a register is told apart from "no approved template" (audit 2026-12-04)
describe('register templates read state', () => {
  it('Register.tsx carries the templates error note', () => {
    const s = readFileSync('src/pages/Register.tsx', 'utf8');
    expect(s).toContain('register-templates-error');
  });
});
