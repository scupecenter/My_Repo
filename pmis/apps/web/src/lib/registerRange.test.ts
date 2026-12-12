import { describe, expect, it } from 'vitest';
import {
  fillInputs,
  groupSkips,
  inRect,
  normaliseRect,
  pasteInputs,
  type RangeSource,
} from './registerRange';

/** G3-3: the range builders over G3-1's writeCells core (the guards and the conversion themselves are tested in writeCells/rangePaste). */
function rec(id: string): RangeSource['record'] {
  return { id, version: 1, state: 'entry', allowed_actions: ['edit'], data: {} };
}

function src(id: string, code: string): RangeSource {
  return { record: rec(id), field: { code, field_type: 'text' } };
}

function sources(): Array<Array<RangeSource | null>> {
  // 3 loaded rows x 4 visible columns: site, two field columns, state (not a field column)
  return [
    [{ record: rec('r1'), field: null }, src('r1', 'a'), src('r1', 'b'), { record: rec('r1'), field: null }],
    [{ record: rec('r2'), field: null }, src('r2', 'a'), src('r2', 'b'), { record: rec('r2'), field: null }],
    [{ record: rec('r3'), field: null }, src('r3', 'a'), src('r3', 'b'), { record: rec('r3'), field: null }],
  ];
}

describe('normaliseRect / inRect', () => {
  it('normalises either corner order and answers membership', () => {
    const rect = normaliseRect({ a: { r: 2, c: 3 }, b: { r: 0, c: 1 } });
    expect(rect).toEqual({ r0: 0, r1: 2, c0: 1, c1: 3 });
    expect(inRect(rect, 1, 2)).toBe(true);
    expect(inRect(rect, 3, 2)).toBe(false);
    expect(inRect(null, 0, 0)).toBe(false);
    expect(normaliseRect(null)).toBeNull();
  });
});

describe('pasteInputs', () => {
  it('one value fills the whole range, field columns only', () => {
    const cells = pasteInputs(sources(), [['only']], { r0: 0, r1: 1, c0: 0, c1: 3 });
    expect(cells.map((x) => [x.record.id, x.field.code, x.text])).toEqual([
      ['r1', 'a', 'only'],
      ['r1', 'b', 'only'],
      ['r2', 'a', 'only'],
      ['r2', 'b', 'only'],
    ]);
  });
  it('a block starts at the top-left cell of the range', () => {
    const cells = pasteInputs(sources(), [['x', 'y'], ['z', 'w']], { r0: 1, r1: 2, c0: 1, c1: 2 });
    expect(cells.map((x) => [x.record.id, x.field.code, x.text])).toEqual([
      ['r2', 'a', 'x'],
      ['r2', 'b', 'y'],
      ['r3', 'a', 'z'],
      ['r3', 'b', 'w'],
    ]);
  });
  it('a block wider than the range is clipped, and positions past the loaded rows are dropped', () => {
    const cells = pasteInputs(sources(), [['x', 'y', 'z']], { r0: 2, r1: 2, c0: 1, c1: 3 });
    expect(cells.map((x) => [x.record.id, x.field.code])).toEqual([
      ['r3', 'a'],
      ['r3', 'b'],
    ]);
    const pastEnd = pasteInputs(sources(), [['x'], ['y'], ['z'], ['w']], { r0: 1, r1: 2, c0: 1, c1: 1 });
    expect(pastEnd.map((x) => x.record.id)).toEqual(['r2', 'r3']);
  });
  it('an empty block pastes nothing', () => {
    expect(pasteInputs(sources(), [], { r0: 0, r1: 0, c0: 1, c1: 1 })).toEqual([]);
  });
});

describe('fillInputs', () => {
  it('copies the top display text of each column to the rows below, field columns only', () => {
    const cells = fillInputs(sources(), { r0: 0, r1: 2, c0: 0, c1: 3 }, ['', 'A-top', 'B-top', '']);
    expect(cells.map((x) => [x.record.id, x.field.code, x.text])).toEqual([
      ['r2', 'a', 'A-top'],
      ['r3', 'a', 'A-top'],
      ['r2', 'b', 'B-top'],
      ['r3', 'b', 'B-top'],
    ]);
  });
  it('a one-row range fills nothing', () => {
    expect(fillInputs(sources(), { r0: 1, r1: 1, c0: 1, c1: 2 }, ['', 'A', 'B', ''])).toEqual([]);
  });
});

describe('groupSkips', () => {
  it('groups by reason, most first, with samples', () => {
    const groups = groupSkips([
      { recordId: 'r1', fieldCode: 'a', reason: 'not_a_number', detail: 'x' },
      { recordId: 'r2', fieldCode: 'a', reason: 'frozen_baseline' },
      { recordId: 'r3', fieldCode: 'a', reason: 'not_a_number', detail: 'y' },
      { recordId: 'r4', fieldCode: 'a', reason: 'not_a_number', detail: 'z' },
    ]);
    expect(groups.map((g) => [g.reason, g.count])).toEqual([
      ['not_a_number', 3],
      ['frozen_baseline', 1],
    ]);
    expect(groups[0]!.samples.map((s) => s.detail)).toEqual(['x', 'y', 'z']);
    expect(groupSkips([])).toEqual([]);
  });
});
