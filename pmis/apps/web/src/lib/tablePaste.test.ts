import { describe, expect, it } from 'vitest';
import { applicable, checkCell, parseClipboard, planFillDown, planPaste, toClipboard } from './tablePaste';

const opts = [{ value: 'open', label: 'Open' }, { value: 'done', label: 'Done' }];
describe('table paste', () => {
  it('parses a spreadsheet range, with quoted cells and CRLF', () => {
    expect(parseClipboard('a\tb\r\nc\t"d\te"\r\n')).toEqual([['a', 'b'], ['c', 'd\te']]);
    expect(toClipboard([['a', 'x\ty'], ['"q"', '']])).toBe('a\t"x\ty"\n"""q"""\t');
  });
  it('checks each text against the editor of its cell', () => {
    expect(checkCell({ input: 'number', initial: '' }, '1,250.5')).toMatchObject({ ok: true, value: 1250.5 });
    expect(checkCell({ input: 'number', initial: '' }, 'abc')).toMatchObject({ ok: false, error: 'bad_number' });
    expect(checkCell({ input: 'date', initial: '' }, '3/9/2026')).toMatchObject({ ok: true, value: '2026-09-03' });
    expect(checkCell({ input: 'date', initial: '' }, '2026-02-31')).toMatchObject({ ok: false, error: 'bad_date' });
    expect(checkCell({ input: 'list', initial: '', options: opts }, 'done')).toMatchObject({ ok: true, value: 'done' });
    expect(checkCell({ input: 'list', initial: '', options: opts }, ' open ')).toMatchObject({ ok: true, value: 'open' });
    expect(checkCell({ input: 'list', initial: '', options: opts }, 'nope')).toMatchObject({ ok: false, error: 'bad_list' });
    expect(checkCell({ input: 'boolean', initial: '' }, 'نعم')).toMatchObject({ ok: true, value: true });
    expect(checkCell(null, 'x')).toMatchObject({ ok: false, error: 'read_only' });
  });
  it('E4 follow-up: uses the import wizard cleaning (one module): Arabic digits, month names, list variants, yes/no words and the closest list values', () => {
    expect(checkCell({ input: 'number', initial: '' }, '١٢٣٤')).toMatchObject({ ok: true, value: 1234 });
    expect(checkCell({ input: 'date', initial: '' }, '12 Mar 2026')).toMatchObject({ ok: true, value: '2026-03-12' });
    expect(checkCell({ input: 'date', initial: '' }, '٢٠٢٦/٠٣/١٢')).toMatchObject({ ok: true, value: '2026-03-12' });
    expect(checkCell({ input: 'date', initial: '' }, 'next week')).toMatchObject({ ok: false, error: 'bad_date' });
    expect(checkCell({ input: 'list', initial: '', options: [{ value: 'in_progress', label: 'In progress' }] }, 'IN-PROGRESS')).toMatchObject({ ok: true, value: 'in_progress' });
    expect(checkCell({ input: 'list', initial: '', options: [{ value: 'in_progress', label: 'In progress' }] }, 'in progres')).toMatchObject({ ok: false, error: 'bad_list', suggest: ['In progress'] });
    expect(checkCell({ input: 'boolean', initial: '' }, 'Y')).toMatchObject({ ok: true, value: true });
    expect(checkCell({ input: 'boolean', initial: '' }, 'maybe')).toMatchObject({ ok: false, error: 'bad_boolean' });
  });

  it('plans a paste from a start cell, drops cells outside the table and skips unchanged ones', () => {
    const cellOf = (r: number, c: number) => ({ row: `R${r}`, col: `C${c}`, edit: c === 1 ? null : { input: 'text' as const, initial: r === 0 && c === 0 ? 'same' : '' } });
    const items = planPaste([['same', 'x'], ['y', 'z']], { r: 0, c: 0 }, 2, 2, cellOf);
    expect(items).toHaveLength(4);
    expect(items.find((x) => x.c === 1)).toMatchObject({ ok: false, error: 'read_only' });
    expect(applicable(items).map((x) => `${x.r}:${x.c}`)).toEqual(['1:0']);
    expect(planPaste([['a'], ['b'], ['c']], { r: 1, c: 0 }, 2, 2, cellOf)).toHaveLength(1);
  });
  it('FR-16: the screen rule (check) marks a cell with its reason in a paste and in a fill down, and never writes it', () => {
    const check = (v: string | number | boolean) => (Number(v) > 100 ? 'Above the limit' : null);
    const cellOf = () => ({ row: 'R', col: 'C', edit: { input: 'number' as const, initial: '', check } });
    const items = planPaste([['5'], ['500'], ['']], { r: 0, c: 0 }, 3, 1, cellOf);
    expect(items.map((x) => x.ok)).toEqual([true, false, true]);
    expect(items[1]).toMatchObject({ error: 'rule', reason: 'Above the limit' });
    expect(applicable(items).map((x) => x.r)).toEqual([0]);
    const fill = planFillDown({ a: { r: 0, c: 0 }, b: { r: 2, c: 0 } }, () => '500', 3, 1, cellOf);
    expect(fill.every((x) => x.error === 'rule')).toBe(true);
  });

  it('fills down the first cell of a range', () => {
    const cellOf = (r: number, c: number) => ({ row: `R${r}`, col: `C${c}`, edit: { input: 'text' as const, initial: '' } });
    const items = planFillDown({ a: { r: 0, c: 0 }, b: { r: 2, c: 0 } }, () => 'v', 5, 1, cellOf);
    expect(items.map((x) => `${x.r}:${x.raw}`)).toEqual(['1:v', '2:v']);
  });
});
