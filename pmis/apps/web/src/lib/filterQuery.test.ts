import { describe, expect, it } from 'vitest';
import type { FilterField } from '@/api/views';
import { formatQuery, parseQuery } from './filterQuery';

const F = (key: string, label_en: string, type: FilterField['type'], operators: FilterField['operators'], options?: { value: string; label_en: string; label_ar: string | null }[]): FilterField =>
  ({ key, label_en, label_ar: null, type, operators, ...(options ? { options } : {}) }) as FilterField;
const fields = [
  F('state', 'Status', 'enum', ['is', 'is_not', 'in', 'not_in', 'empty', 'not_empty'], [{ value: 'open', label_en: 'Open', label_ar: null }, { value: 'closed', label_en: 'Closed', label_ar: null }]),
  F('site_code', 'Site code', 'text', ['contains', 'not_contains', 'is', 'is_not', 'empty', 'not_empty']),
  F('f:amount', 'Amount', 'number', ['eq', 'ne', 'lt', 'lte', 'gt', 'gte', 'between', 'empty', 'not_empty']),
  F('due', 'Due date', 'date', ['is', 'before', 'after', 'between', 'in_last_days', 'in_next_days', 'empty', 'not_empty']),
  F('f:urgent', 'Urgent', 'bool', ['is']),
];
const ok = (s: string) => { const r = parseQuery(s, fields); if (!r.tree) throw new Error(JSON.stringify(r.error)); return r.tree; };

describe('FT-31 filter query language', () => {
  it('reads a flat AND with enum labels, numbers, dates and booleans', () => {
    expect(ok('Status is open AND f:amount >= 100 AND due before today+7 AND f:urgent = yes')).toEqual({ op: 'and', items: [
      { field: 'state', operator: 'is', value: 'open' },
      { field: 'f:amount', operator: 'gte', value: 100 },
      { field: 'due', operator: 'before', value: { rel: 'today', offset: 7 } },
      { field: 'f:urgent', operator: 'is', value: true },
    ] });
  });
  it('reads OR groups in brackets and keeps two levels', () => {
    const t = ok('state = open AND (site_code contains "RY" OR site_code contains "AB")');
    expect(t.op).toBe('and');
    expect(t.items[1]).toEqual({ op: 'or', items: [{ field: 'site_code', operator: 'contains', value: 'RY' }, { field: 'site_code', operator: 'contains', value: 'AB' }] });
    expect(ok('(state = open AND f:amount > 1) OR state = closed').op).toBe('or');
  });
  it('reads lists, between, last days and empty checks', () => {
    expect(ok('state in (open, closed)').items[0]).toEqual({ field: 'state', operator: 'in', value: ['open', 'closed'] });
    expect(ok('f:amount between 1 and 5').items[0]).toEqual({ field: 'f:amount', operator: 'between', value: [1, 5] });
    expect(ok('due in last 30 days').items[0]).toEqual({ field: 'due', operator: 'in_last_days', value: 30 });
    expect(ok('site_code is not empty').items[0]).toEqual({ field: 'site_code', operator: 'not_empty' });
    expect(ok('Site code not contains x').items[0]).toEqual({ field: 'site_code', operator: 'not_contains', value: 'x' });
  });
  it('names the problem and where it is', () => {
    const e = (s: string) => parseQuery(s, fields).error;
    expect(e('')?.code).toBe('empty');
    expect(e('nope = 1')).toMatchObject({ code: 'unknown_field', at: 0 });
    expect(e('state > 3')?.code).toBe('bad_operator');
    expect(e('f:amount = abc')?.code).toBe('bad_value');
    expect(e('state = nothing')?.code).toBe('bad_value');
    expect(e('(state = open')?.code).toBe('unclosed');
    expect(e('state = open )')?.code).toBe('unexpected');
    expect(e('a = 1 AND (b = 1 OR (c = 1 AND d = 1))')?.code).toBe('unknown_field');
    expect(e('state = open AND (f:amount = 1 OR (site_code = x AND f:amount = 2))')?.code).toBe('too_deep');
  });
  it('writes a tree back as text that reads to the same tree', () => {
    for (const s of ['state = open AND (site_code contains RY OR site_code contains AB)', 'state in (open, closed) OR due in next 5 days', 'f:amount between 1 and 5 AND due after today-3', 'site_code is empty']) {
      const t = ok(s);
      expect(ok(formatQuery(t))).toEqual(t);
    }
  });
  it('reports the character position of each error', () => {
    const e = (s: string) => parseQuery(s, fields).error;
    expect(e('state = open AND nope = 1')).toMatchObject({ code: 'unknown_field', at: 17 });
    expect(e('state = open )')).toMatchObject({ code: 'unexpected', at: 13 });
    expect(e('f:amount = abc')).toMatchObject({ code: 'bad_value', at: 11 });
    expect(e('state > 3')).toMatchObject({ code: 'bad_operator' });
    expect(typeof e('(state = open')?.at).toBe('number');
  });
  it('round-trips every operator shape, quoted text and nested groups', () => {
    for (const s of [
      'state is not open', 'state not in (open, closed)', 'site_code contains "a b" AND site_code is not empty',
      'due between today-7 and today+7 AND due in last 3 days', 'f:amount != 5 AND f:amount <= 9 AND f:amount < 10',
      'f:urgent = no OR (state = open AND (site_code is empty OR f:amount > 1))'.replace('(site_code is empty OR f:amount > 1)', 'f:amount > 1'),
    ]) {
      const t = ok(s);
      expect(ok(formatQuery(t))).toEqual(t);
    }
  });
});
