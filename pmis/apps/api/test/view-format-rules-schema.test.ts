import { describe, expect, it } from 'vitest';
import { columnsSchema } from '../src/views/saved-views.service';

/** 0.15.1380 (grid Excel b4): the saved-view rules accept the scale and databar column visuals. */
describe('columns.rules validation (0.15.1380, grid Excel b4)', () => {
  it('accepts the scale and databar display ops and keeps the discrete ones', () => {
    const ok = columnsSchema.safeParse({ rules: [
      { id: 'r1', col: 'f:receipt_pct', op: 'scale', tone: 'red', tone2: 'green', scope: 'cell' },
      { id: 'r2', col: 'f:receipt_pct', op: 'databar', tone: 'blue', scope: 'cell' },
      { id: 'r3', col: 'site', op: 'contains', value: 'A', tone: 'amber', scope: 'row' },
    ] });
    expect(ok.success).toBe(true);
  });
  it('rejects a scale rule without its high tone and an unknown op', () => {
    expect(columnsSchema.safeParse({ rules: [{ id: 'r1', col: 'f:receipt_pct', op: 'scale', tone: 'red', scope: 'cell' }] }).success).toBe(false);
    expect(columnsSchema.safeParse({ rules: [{ id: 'r1', col: 'site', op: 'median', tone: 'red', scope: 'cell' }] }).success).toBe(false);
  });
});
