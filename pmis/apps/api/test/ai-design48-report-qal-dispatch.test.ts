import { describe, expect, it } from 'vitest';
import { REPORT_QAL_OPS } from '../src/ai-design48/report-qal.dispatch';

/** Acceptance surface contract: every item has a typed operation, no scope/permissions field is ever asked from the client. */
describe('ai48 report-qal operations', () => {
  it('covers every item with typed fields and no forged-scope field', () => {
    const covered = new Set(REPORT_QAL_OPS.map((o) => o.item));
    for (const item of ["AI-03.17", "QAL-08", "QAL-19", "QAL-22", "QAL-24", "QAL-25", "QAL-28"]) expect(covered.has(item) || item.startsWith('SURF')).toBe(true);
    for (const op of REPORT_QAL_OPS) {
      for (const field of op.fields) {
        expect(['scope', 'permissions', 'tenantId', 'userId', 'roles', 'regions']).not.toContain(field.name);
      }
    }
  });
});
