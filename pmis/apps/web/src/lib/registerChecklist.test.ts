import { describe, expect, it } from 'vitest';
import type { FilterTree } from '@/api/views';
import { checklistSelOf, withChecklist, withoutField } from './registerChecklist';

// Grid Excel features, batch 2 (0.15.1637): the column checklist maps onto the filter tree (an `in` list, plus `empty`
// in an or-subgroup when the blanks join) and leaves the conditions of the other fields alone.
const OTHER: FilterTree = { op: 'and', items: [{ field: 'state', operator: 'is', value: 'Open' }] };

describe('withoutField', () => {
  it('drops the conditions of the field, top level and in subgroups, and prunes empty subgroups', () => {
    const tree: FilterTree = {
      op: 'and',
      items: [
        { field: 'state', operator: 'is', value: 'Open' },
        { field: 'f:pr_no', operator: 'in', value: ['PR-1'] },
        { op: 'or', items: [{ field: 'f:pr_no', operator: 'in', value: ['PR-2'] }, { field: 'f:pr_no', operator: 'empty' }] },
      ],
    };
    expect(withoutField(tree, 'f:pr_no')).toEqual(OTHER);
    expect(withoutField(null, 'f:pr_no')).toBeNull();
    expect(withoutField(OTHER, 'f:pr_no')).toEqual(OTHER);
  });
  it('is null when nothing is left', () => {
    expect(withoutField({ op: 'and', items: [{ field: 'f:pr_no', operator: 'empty' }] }, 'f:pr_no')).toBeNull();
  });
});

describe('checklistSelOf', () => {
  it('reads the values and the blanks back', () => {
    expect(checklistSelOf(null, 'f:pr_no')).toEqual({ values: [], blanks: false });
    expect(checklistSelOf(OTHER, 'f:pr_no')).toEqual({ values: [], blanks: false });
    const tree = withChecklist(OTHER, 'f:pr_no', { values: ['PR-1', 'PR-2'], blanks: true });
    expect(checklistSelOf(tree, 'f:pr_no')).toEqual({ values: ['PR-1', 'PR-2'], blanks: true });
  });
});

describe('withChecklist', () => {
  it('adds one in-condition for values only', () => {
    expect(withChecklist(null, 'f:pr_no', { values: ['PR-1'], blanks: false })).toEqual({
      op: 'and', items: [{ field: 'f:pr_no', operator: 'in', value: ['PR-1'] }],
    });
  });
  it('wraps values and blanks in an or-subgroup', () => {
    expect(withChecklist(null, 'f:pr_no', { values: ['PR-1'], blanks: true })).toEqual({
      op: 'and',
      items: [{ op: 'or', items: [{ field: 'f:pr_no', operator: 'in', value: ['PR-1'] }, { field: 'f:pr_no', operator: 'empty' }] }],
    });
  });
  it('adds a bare empty condition for blanks only', () => {
    expect(withChecklist(null, 'f:pr_no', { values: [], blanks: true })).toEqual({
      op: 'and', items: [{ field: 'f:pr_no', operator: 'empty' }],
    });
  });
  it('replaces the old condition of the field and keeps the rest', () => {
    const first = withChecklist(OTHER, 'f:pr_no', { values: ['PR-1'], blanks: false });
    const second = withChecklist(first, 'f:pr_no', { values: ['PR-9'], blanks: false });
    expect(second).toEqual({ op: 'and', items: [...OTHER.items, { field: 'f:pr_no', operator: 'in', value: ['PR-9'] }] });
    expect(withChecklist(second, 'f:pr_no', null)).toEqual(OTHER);
    expect(withChecklist(second, 'f:pr_no', { values: [], blanks: false })).toEqual(OTHER);
  });
});
