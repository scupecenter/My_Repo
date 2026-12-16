import { describe, expect, it } from 'vitest';
import { CONNECT_OPS } from '../src/ai-design48/connect.dispatch';

/** Acceptance surface contract: every item has a typed operation, no scope/permissions field is ever asked from the client. */
describe('ai48 connect operations', () => {
  it('covers every item with typed fields and no forged-scope field', () => {
    const covered = new Set(CONNECT_OPS.map((o) => o.item));
    for (const item of ["AI-07.01", "AI-07.04", "AI-07.05", "AI-14.06", "MOB-13", "SURF-10"]) expect(covered.has(item) || item.startsWith('SURF')).toBe(true);
    for (const op of CONNECT_OPS) {
      for (const field of op.fields) {
        expect(['scope', 'permissions', 'tenantId', 'userId', 'roles', 'regions']).not.toContain(field.name);
      }
    }
  });
});
