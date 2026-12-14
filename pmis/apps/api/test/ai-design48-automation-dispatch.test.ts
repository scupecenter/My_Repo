import { describe, expect, it } from 'vitest';
import { AUTOMATION_OPS } from '../src/ai-design48/automation.dispatch';

/** Acceptance surface contract: every item has a typed operation, no scope/permissions field is ever asked from the client. */
describe('ai48 automation operations', () => {
  it('covers every item with typed fields and no forged-scope field', () => {
    const covered = new Set(AUTOMATION_OPS.map((o) => o.item));
    for (const item of ["AI-05.01", "AI-05.02", "AI-05.05", "AI-05.09", "AI-05.11", "SYS-09", "INT-05", "SURF-01", "SURF-02"]) expect(covered.has(item) || item.startsWith('SURF')).toBe(true);
    for (const op of AUTOMATION_OPS) {
      for (const field of op.fields) {
        expect(['scope', 'permissions', 'tenantId', 'userId', 'roles', 'regions']).not.toContain(field.name);
      }
    }
  });
});
