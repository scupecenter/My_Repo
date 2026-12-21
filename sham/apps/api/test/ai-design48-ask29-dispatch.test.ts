import { describe, expect, it } from 'vitest';
import { ASK29_OPS } from '../src/ai-design48/ask29.dispatch';

/** Acceptance surface contract: every one of the 29 items has a typed
 * operation and no scope/permissions field is ever asked from the client. */
describe('ai48 ask29 operations', () => {
  it('covers every item with typed fields and no forged-scope field', () => {
    const covered = new Set(ASK29_OPS.map((o) => o.item));
    for (const item of ['PLATREV-08','AI-11.02','AI-13.01','AI-13.02','AI-13.03','AI-13.06','AI-13.07','AI-13.08','AI-13.09','AI-13.10','ASK-01','ASK-02','ASK-03','ASK-04','ASK-05','ASK-06','ASK-07','ASK-08','ASK-09','ASK-10','ASK-11','ASK-12','INT-01','INT-02','INT-03','INT-04','INT-06','INT-07','INT-08']) expect(covered.has(item)).toBe(true);
    expect(ASK29_OPS).toHaveLength(29);
    for (const op of ASK29_OPS) {
      for (const field of op.fields) {
        expect(['scope', 'permissions', 'tenantId', 'userId', 'roles', 'regions']).not.toContain(field.name);
      }
    }
  });
});
