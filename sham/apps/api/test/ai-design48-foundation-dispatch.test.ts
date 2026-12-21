import { describe, expect, it } from 'vitest';
import { FOUNDATION_OPS } from '../src/ai-design48/foundation.dispatch';

/** Acceptance surface contract: every item has a typed operation, no scope/permissions field is ever asked from the client. */
describe('ai48 foundation operations', () => {
  it('covers every item with typed fields and no forged-scope field', () => {
    const covered = new Set(FOUNDATION_OPS.map((o) => o.item));
    for (const item of ["AI-01.05", "AI-04.04", "AI-11.01", "AI-13.04", "AI-13.05", "SYS-03", "SEC-06"]) expect(covered.has(item) || item.startsWith('SURF')).toBe(true);
    for (const op of FOUNDATION_OPS) {
      for (const field of op.fields) {
        expect(['scope', 'permissions', 'tenantId', 'userId', 'roles', 'regions']).not.toContain(field.name);
      }
    }
  });
});
