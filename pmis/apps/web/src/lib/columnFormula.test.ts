import { describe, expect, it } from 'vitest';
import { parseFormula, formulaText, formulaDisplay, formulaColumns } from './columnFormula';

const codes = ['price', 'qty', 'discount', 'total'];
describe('parseFormula', () => {
  it('parses precedence and parentheses', () => {
    const r = parseFormula('price*qty-discount', codes);
    expect(r).toEqual({ ok: true, expr: { op: 'sub', args: [{ op: 'mul', args: [{ field: 'price' }, { field: 'qty' }] }, { field: 'discount' }] } });
    expect(formulaText((r.ok ? r.expr : (() => { throw new Error('parse failed'); })()))).toBe('((price*qty)-discount)');
  });
  it('parses functions and constants', () => {
    const r = parseFormula('round(total / 3, 2)', codes);
    expect(r).toEqual({ ok: true, expr: { op: 'round', args: [{ op: 'div', args: [{ field: 'total' }, { const: 3 }] }], digits: 2 } });
    expect(parseFormula('max(price, qty, 5)', codes).ok).toBe(true);
  });
  it('negates', () => {
    expect(parseFormula('-price', codes)).toEqual({ ok: true, expr: { op: 'sub', args: [{ const: 0 }, { field: 'price' }] } });
  });
  it('rejects bad input', () => {
    expect(parseFormula('', codes)).toMatchObject({ ok: false, error: 'empty' });
    expect(parseFormula('price +', codes)).toMatchObject({ ok: false, error: 'syntax' });
    expect(parseFormula('price $ 2', codes)).toMatchObject({ ok: false, error: 'syntax' });
    expect(parseFormula('(price', codes)).toMatchObject({ ok: false, error: 'syntax' });
    expect(parseFormula('price*nope', codes)).toMatchObject({ ok: false, error: 'unknown_column', detail: 'nope' });
    expect(parseFormula('round(price, 9)', codes)).toMatchObject({ ok: false, error: 'syntax' });
    expect(parseFormula('min(price)', codes)).toMatchObject({ ok: false, error: 'syntax' });
  });
  it('limits size', () => {
    expect(parseFormula(Array(30).fill('price').join('+'), codes)).toMatchObject({ ok: false, error: 'too_big' });
  });
});

/** C3-7 (0.15.10422): the display text of a formula and the columns it reads (the sample inputs of a test). */
describe('formulaDisplay and formulaColumns', () => {
  it('renders an expression and a two-column form', () => {
    expect(formulaDisplay({ expr: { op: 'add', args: [{ field: 'price' }, { field: 'qty' }] } })).toBe('(price+qty)');
    expect(formulaDisplay({ op: 'sum', a: 'price', b: 'qty' })).toBe('sum(price, qty)');
    expect(formulaDisplay({ op: 'days_between', a: 'start', b: 'end' })).toBe('days_between(start, end)');
    expect(formulaDisplay(undefined)).toBeUndefined();
  });
  it('lists the columns a formula reads, in order', () => {
    expect(formulaColumns({ expr: { op: 'sub', args: [{ field: 'a' }, { op: 'mul', args: [{ field: 'b' }, { const: 2 }] }] } })).toEqual(['a', 'b']);
    expect(formulaColumns({ op: 'ratio', a: 'x', b: 'y' })).toEqual(['x', 'y']);
    expect(formulaColumns({ op: 'sum', a: 'x', b: '' })).toEqual(['x']);
    expect(formulaColumns(undefined)).toEqual([]);
  });
});

import { evaluateFormula, parseReportFormulaSubset, toReportFormulaText, FORMULA_ENGINE } from './columnFormula';
describe('one formula engine (package I): shared subset with report calculated fields', () => {
  it('pins the shared semantics: null propagates, division by zero is null, round matches', () => {
    const r = parseFormula('round(price*qty/discount, 2)', codes);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(evaluateFormula(r.expr, { price: 10, qty: 3, discount: 4 })).toBe(7.5);
    expect(evaluateFormula(r.expr, { price: 10, qty: 3, discount: 0 })).toBeNull();
    expect(evaluateFormula(r.expr, { price: 10, qty: 3 })).toBeNull();
    expect(evaluateFormula(r.expr, { price: 'x', qty: 3, discount: 4 })).toBeNull();
    const m = parseFormula('min(price, qty)', codes);
    if (m.ok) expect(evaluateFormula(m.expr, { price: 5 })).toBeNull();
    expect(FORMULA_ENGINE.divisionByZero).toBe('null');
  });
  it('round-trips to report-surface text and back', () => {
    const r = parseFormula('(price*qty)-max(discount, 5)', codes);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const text = toReportFormulaText(r.expr);
    expect(text).toBe('(([price]*[qty])-MAX([discount], 5))');
    const back = parseReportFormulaSubset(text, codes);
    expect(back).toEqual(r);
    expect(parseReportFormulaSubset('ROUND([total] / 3, 2)', codes).ok).toBe(true);
  });
  it('refuses report-only widenings instead of silently accepting them', () => {
    for (const src of ["IF([price] > 1, 1, 0)", '[calc:other] + 1', "UPPER('x')", '[price] % 2', '[price] = 1']) {
      expect(parseReportFormulaSubset(src, codes)).toMatchObject({ ok: false, error: 'syntax' });
    }
  });
});
