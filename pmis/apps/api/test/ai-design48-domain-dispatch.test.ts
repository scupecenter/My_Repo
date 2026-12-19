import { describe, expect, it } from 'vitest';
import { DOMAIN_OPS } from '../src/ai-design48/domain.dispatch';

/** Acceptance surface contract: every item has a typed operation, no scope/permissions field is ever asked from the client. */
describe('ai48 domain operations', () => {
  it('covers every item with typed fields and no forged-scope field', () => {
    const covered = new Set(DOMAIN_OPS.map((o) => o.item));
    for (const item of ["AI-06.02", "AI-06.03", "AI-06.06", "AI-08.02", "AI-08.03", "AI-08.04", "AI-08.05", "AI-09.01", "AI-09.03", "AI-09.05", "AI-10.02"]) expect(covered.has(item) || item.startsWith('SURF')).toBe(true);
    for (const op of DOMAIN_OPS) {
      for (const field of op.fields) {
        expect(['scope', 'permissions', 'tenantId', 'userId', 'roles', 'regions']).not.toContain(field.name);
      }
    }
  });
});
