import { describe, expect, it } from 'vitest';
import { applyCanvas, canvasItemSchema } from '../src/reports/report-layout';

/** Contract 0.15.612: the canvas picks, orders and sizes the columns of a run; rows keep every value. */
const col = (code: string) => ({ code, label_en: code, label_ar: code, kind: 'text' as const });
const run = { columns: [col('a'), col('b'), col('c')], rows: [{ a: 1, b: 2, c: 3 }] } as never as Parameters<typeof applyCanvas>[0];

describe('report canvas', () => {
  it('keeps the order and width asked for and the full list as available_columns', () => {
    const out = applyCanvas(run, [{ code: 'c', width: 'wide' }, { code: 'a', width: 'normal' }]);
    expect(out.columns.map((c) => [c.code, c.width])).toEqual([['c', 'wide'], ['a', 'normal']]);
    expect(out.available_columns?.map((c) => c.code)).toEqual(['a', 'b', 'c']);
    expect(out.rows).toEqual([{ a: 1, b: 2, c: 3 }]);
  });
  it('skips unknown and repeated codes, and an empty or all-unknown canvas leaves the columns as they are', () => {
    expect(applyCanvas(run, [{ code: 'zz', width: 'normal' }, { code: 'b', width: 'narrow' }, { code: 'b', width: 'wide' }]).columns.map((c) => [c.code, c.width])).toEqual([['b', 'narrow']]);
    expect(applyCanvas(run, [])).toBe(run);
    expect(applyCanvas(run, [{ code: 'zz', width: 'normal' }])).toBe(run);
  });
  it('the schema takes at most 40 items, a code shape and three widths', () => {
    expect(canvasItemSchema.parse({ code: 'a' }).width).toBe('normal');
    expect(canvasItemSchema.safeParse({ code: 'A b' }).success).toBe(false);
    expect(canvasItemSchema.safeParse({ code: 'a', width: 'huge' }).success).toBe(false);
  });
});
