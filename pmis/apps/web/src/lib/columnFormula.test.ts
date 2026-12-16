import { describe, expect, it } from 'vitest';
import { parseFormula, formulaText } from './columnFormula';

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
  it('parses dates, text, tests and if with types from the columns', () => {
    const types = { due: 'date', done: 'date', title: 'text', qty: 'number' } as const;
    const cs = Object.keys(types);
    const r = parseFormula('if(done > due, days_between(due, done), 0)', cs, types);
    expect(r).toEqual({ ok: true, expr: { op: 'if', args: [{ op: 'gt', as: 'date', args: [{ field: 'done' }, { field: 'due' }] }, { op: 'days_between', args: [{ field: 'due' }, { field: 'done' }] }, { const: 0 }] } });
    expect(parseFormula('len(lower(title)) + dow(add_days(due, 10)) * qty', cs, types).ok).toBe(true);
    expect(parseFormula('if(title = "a", 1, 2)', cs, types).ok).toBe(true);
    expect(parseFormula('days_between(date("2026-01-01"), due)', cs, types).ok).toBe(true);
    const text = parseFormula('abs(qty - 3)', cs, types);
    expect(formulaText(text.ok ? text.expr : { const: 0 })).toBe('abs((qty-3))');
  });
  it('refuses a mix of types and a result that is not a number', () => {
    const types = { due: 'date', title: 'text', qty: 'number' } as const;
    const cs = Object.keys(types);
    expect(parseFormula('due + qty', cs, types)).toMatchObject({ ok: false, error: 'type' });
    expect(parseFormula('title = qty', cs, types)).toMatchObject({ ok: false, error: 'type' });
    expect(parseFormula('lower(title)', cs, types)).toMatchObject({ ok: false, error: 'type' });
    expect(parseFormula('date("2026-13-xx")', cs, types)).toMatchObject({ ok: false });
  });
  it('parses the text and date breadth: upper, trim, left, right, substr, today, and link parts typed from the linked register', () => {
    const types = { title: 'text', due: 'date', qty: 'number', 'link:site.price': 'number', 'link:site.name': 'text' } as const;
    const cs = ['title', 'due', 'qty'];
    expect(parseFormula('len(upper(trim(title))) + len(left(title, 2))', cs, types).ok).toBe(true);
    expect(parseFormula('len(right(title, 2)) + len(substr(title, 2, 3))', cs, types).ok).toBe(true);
    expect(parseFormula('days_between(today(), due)', cs, types).ok).toBe(true);
    expect(parseFormula('year(today()) + month(due) + day(due)', cs, types).ok).toBe(true);
    const r = parseFormula('qty * link(site, price)', cs, types);
    expect(r).toEqual({ ok: true, expr: { op: 'mul', args: [{ field: 'qty' }, { link: { field: 'site', source: 'price' } }] } });
    expect(formulaText(r.ok ? r.expr : { const: 0 })).toBe('(qty*link(site, price))');
    expect(parseFormula('len(link(site, name))', cs, types).ok).toBe(true);
    expect(parseFormula('link(site, nope)', cs, types)).toMatchObject({ ok: false, error: 'unknown_column', detail: 'site.nope' });
    expect(parseFormula('link(site)', cs, types)).toMatchObject({ ok: false, error: 'syntax' });
    expect(parseFormula('left(title)', cs, types)).toMatchObject({ ok: false, error: 'syntax' });
    expect(parseFormula('left(qty, 2)', cs, types)).toMatchObject({ ok: false, error: 'type' });
    expect(parseFormula('today()', cs, types)).toMatchObject({ ok: false, error: 'type' });
  });
  it('accepts the aliases length, date_add and date_diff', () => {
    const types = { title: 'text', due: 'date', done: 'date' } as const;
    const cs = Object.keys(types);
    expect(parseFormula('length(title)', cs, types)).toEqual({ ok: true, expr: { op: 'length', args: [{ field: 'title' }] } });
    expect(parseFormula('days_between(due, date_add(done, 2))', cs, types).ok).toBe(true);
    expect(parseFormula('date_diff(done, due)', cs, types)).toEqual({ ok: true, expr: { op: 'date_diff', args: [{ field: 'done' }, { field: 'due' }] } });
    expect(parseFormula('date_diff(done, 3)', cs, types)).toMatchObject({ ok: false, error: 'type' });
    expect(parseFormula('length(due)', cs, types)).toMatchObject({ ok: false, error: 'type' });
  });
});
