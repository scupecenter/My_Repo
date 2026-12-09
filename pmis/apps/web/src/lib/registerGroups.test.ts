import { describe, expect, it } from 'vitest';
import { sameGroup, buildGroupEntries, formatGroup, groupedSort, groupKeyOf, pathKey, parseGroup, rowGroupValue } from './registerGroups';

const row = (id: string, state: string, cat: string | null, sub?: string) => ({ id, state, site_code: null, record_type: null, data: { cat, sub } });
const rows = [row('1', 'entry', 'A', 'p'), row('2', 'entry', 'A', 'q'), row('3', 'entry', 'B', 'p'), row('4', 'entry', null, 'p')];

describe('register row grouping helpers', () => {
  it('parses and formats the group keys, two at most, no repeat', () => {
    expect(parseGroup('a, b,a,c')).toEqual(['a', 'b']);
    expect(formatGroup(['a', 'b'])).toBe('a,b');
    expect(parseGroup('')).toEqual([]);
  });
  it('groups text, list, date and system columns, not numbers or multi-value fields', () => {
    expect(groupKeyOf('f:cat', 'text')).toBe('cat');
    expect(groupKeyOf('f:n', 'number')).toBe('');
    expect(groupKeyOf('f:m', 'list', true)).toBe('');
    expect(groupKeyOf('state')).toBe('state');
    expect(groupKeyOf('region')).toBe('');
  });
  it('sorts by the group keys first and keeps the person\'s own keys after them, 4 at most', () => {
    expect(groupedSort(['cat'], [{ col: 'cat', dir: 'desc' }, { col: 'state', dir: 'desc' }])).toBe('cat.asc,state.desc');
    expect(groupedSort(['a', 'b'], [{ col: 'c', dir: 'asc' }, { col: 'd', dir: 'asc' }, { col: 'e', dir: 'asc' }])).toBe('a.asc,b.asc,c.asc,d.asc');
  });
  it('reads a row value, blank as null', () => {
    expect(rowGroupValue(rows[3]!, 'cat')).toBeNull();
    expect(rowGroupValue(rows[0]!, 'state')).toBe('entry');
  });
  it('draws a header where a group starts and hides the rows of a folded group', () => {
    const e = buildGroupEntries(rows, ['cat'], [{ value: 'A', count: 2, cols: {} }, { value: 'B', count: 1, cols: {} }, { value: null, count: 1, cols: {} }], new Set(), false);
    expect(e.map((x) => (x.kind === 'head' ? `H${x.level}:${x.path.join('/')}` : `r${x.row.id}`))).toEqual(['H0:A', 'r1', 'r2', 'H0:B', 'r3', 'H0:', 'r4']);
    const f = buildGroupEntries(rows, ['cat'], undefined, new Set([pathKey(['A'])]), false);
    expect(f.map((x) => (x.kind === 'head' ? 'H' : x.row.id))).toEqual(['H', 'H', '3', 'H', '4']);
    expect(f[0]).toMatchObject({ kind: 'head', open: false });
  });
  it('two levels: a sub header where the second value changes; folding the parent hides the children', () => {
    const e = buildGroupEntries(rows, ['cat', 'sub'], undefined, new Set(), false);
    expect(e.map((x) => (x.kind === 'head' ? `H${x.level}` : x.row.id))).toEqual(['H0', 'H1', '1', 'H1', '2', 'H0', 'H1', '3', 'H0', 'H1', '4']);
    const f = buildGroupEntries(rows, ['cat', 'sub'], undefined, new Set([pathKey(['A'])]), false);
    expect(f.filter((x) => x.kind === 'row').map((x) => (x as { row: { id: string } }).row.id)).toEqual(['3', '4']);
  });
  it('shows the groups the loaded rows have not reached as folded headers while more pages wait', () => {
    const groups = [{ value: 'A', count: 2, cols: {} }, { value: 'Z', count: 9, cols: {} }];
    const e = buildGroupEntries(rows.slice(0, 2), ['cat'], groups, new Set(), true);
    const last = e[e.length - 1]!;
    expect(last).toMatchObject({ kind: 'head', reached: false, open: false, path: ['Z'] });
    expect(buildGroupEntries(rows.slice(0, 2), ['cat'], groups, new Set(), false).filter((x) => x.kind === 'head')).toHaveLength(1);
  });
  it('lets a range extend only inside one group', () => {
    expect(sameGroup(rows[0]!, rows[1]!, ['cat'])).toBe(true);
    expect(sameGroup(rows[0]!, rows[2]!, ['cat'])).toBe(false);
    expect(sameGroup(rows[0]!, rows[1]!, ['cat', 'sub'])).toBe(false);
    expect(sameGroup(rows[0]!, rows[2]!, [])).toBe(true);
  });
  it('groups a date column by calendar month only for the keys asked, on rows and on the same-group test', () => {
    const d = (id: string, due: string | null) => ({ id, state: 'entry', site_code: null, record_type: null, data: { due } });
    const m = new Set(['due']);
    expect(rowGroupValue(d('1', '2026-12-05'), 'due')).toBe('2026-12-05');
    expect(rowGroupValue(d('1', '2026-12-05'), 'due', m)).toBe('2026-12');
    expect(rowGroupValue(d('1', null), 'due', m)).toBeNull();
    expect(rowGroupValue(d('1', '2026-12-05'), 'state', m)).toBe('entry');
    expect(sameGroup(d('1', '2026-12-05'), d('2', '2026-12-28'), ['due'], m)).toBe(true);
    expect(sameGroup(d('1', '2026-12-05'), d('2', '2026-12-28'), ['due'])).toBe(false);
    const e = buildGroupEntries([d('1', '2026-11-30'), d('2', '2026-12-01'), d('3', '2026-12-30')], ['due'], [{ value: '2026-11', count: 1, cols: {} }, { value: '2026-12', count: 2, cols: {} }], new Set(), false, m);
    expect(e.map((x) => (x.kind === 'head' ? `H${x.level}:${x.path.join('/')}` : `r${x.row.id}`))).toEqual(['H0:2026-11', 'r1', 'H0:2026-12', 'r2', 'r3']);
  });
});
