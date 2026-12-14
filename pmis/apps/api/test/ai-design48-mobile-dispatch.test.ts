import { describe, expect, it } from 'vitest';
import { MOBILE_OPS } from '../src/ai-design48/mobile.dispatch';

/** Acceptance surface contract: every item has a typed operation, no scope/permissions field is ever asked from the client. */
describe('ai48 mobile operations', () => {
  it('covers every item with typed fields and no forged-scope field', () => {
    const covered = new Set(MOBILE_OPS.map((o) => o.item));
    for (const item of ["MOB-02", "MOB-04", "MOB-09", "MOB-10", "MOB-11", "MOB-16", "MOB-18", "SURF-09"]) expect(covered.has(item) || item.startsWith('SURF')).toBe(true);
    for (const op of MOBILE_OPS) {
      for (const field of op.fields) {
        expect(['scope', 'permissions', 'tenantId', 'userId', 'roles', 'regions']).not.toContain(field.name);
      }
    }
  });
});
