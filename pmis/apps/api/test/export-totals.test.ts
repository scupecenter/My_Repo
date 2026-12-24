import { describe, expect, it } from 'vitest';
import { ExportTotals, EXPORT_TOTALS_SCOPE } from '../src/exports/export-totals';

describe('export totals block (C3-4)', () => {
  it('declares its scope and totals each numeric column with the five functions', () => {
    const t = new ExportTotals(3);
    t.add(['S-001', 2, 'note']);
    t.add(['S-002', 4, null]);
    t.add(['S-003', null, 'x']);
    const block = t.block();
    expect(block[0]).toEqual([EXPORT_TOTALS_SCOPE, null, null]);
    expect(block[1]).toEqual(['Sum', 6, null]);
    expect(block[2]).toEqual(['Average', 3, null]);
    expect(block[3]).toEqual(['Count', 2, null]);
    expect(block[4]).toEqual(['Min', 2, null]);
    expect(block[5]).toEqual(['Max', 4, null]);
  });

  it('no numbers, no block: a text-only export stays exactly as it was', () => {
    const t = new ExportTotals(2);
    t.add(['S-001', 'note']);
    expect(t.any).toBe(false);
    expect(t.block()).toEqual([]);
  });
});
