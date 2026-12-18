import { describe, expect, it } from 'vitest';
import { newClientErrorId } from './clientError';

describe('client error id (Strix 2026-12-18: no weak randomness)', () => {
  it('is E- plus 8 hex digits', () => {
    expect(newClientErrorId()).toMatch(/^E-[0-9A-F]{8}$/);
  });
  it('does not repeat across a burst', () => {
    const ids = new Set(Array.from({ length: 200 }, () => newClientErrorId()));
    expect(ids.size).toBe(200);
  });
});
