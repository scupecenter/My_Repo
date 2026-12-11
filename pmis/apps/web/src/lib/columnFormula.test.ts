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
