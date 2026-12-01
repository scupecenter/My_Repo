import type { FilterCondition, FilterTree } from '@/api/views';

/** Grid Excel features, batch 2 (0.15.1637): the selection of a column checklist - the picked values and whether the blanks join them. */
export type ChecklistSel = { values: string[]; blanks: boolean };

const isCond = (x: FilterTree['items'][number]): x is FilterCondition => typeof (x as FilterCondition).field === 'string';

/** The tree without the conditions on `field` (top level and one subgroup deep); null when nothing is left. */
export function withoutField(tree: FilterTree | null, field: string): FilterTree | null {
  if (!tree) return null;
  const items = tree.items
    .map((x) => {
      if (isCond(x)) return x.field === field ? null : x;
      const sub = x.items.filter((c) => c.field !== field);
      return sub.length ? { ...x, items: sub } : null;
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);
  return items.length ? { ...tree, items } : null;
}

/** The checklist selection of a field as the tree carries it (an `in` list plus an `empty` condition, at the top or in a subgroup). */
export function checklistSelOf(tree: FilterTree | null, field: string): ChecklistSel {
  const out: ChecklistSel = { values: [], blanks: false };
  if (!tree) return out;
  const conds: FilterCondition[] = tree.items.flatMap((x) => (isCond(x) ? [x] : x.items));
  for (const c of conds) {
    if (c.field !== field) continue;
    if (c.operator === 'in' && Array.isArray(c.value)) out.values.push(...c.value.map(String));
    if (c.operator === 'empty') out.blanks = true;
  }
  return out;
}

/**
 * The tree with the checklist of `field` set to `sel` (null or an empty selection clears it): the values as one `in`
 * condition, in an or-subgroup with `empty` when the blanks join.
 */
export function withChecklist(tree: FilterTree | null, field: string, sel: ChecklistSel | null): FilterTree | null {
  const clean = withoutField(tree, field);
  if (!sel || (!sel.values.length && !sel.blanks)) return clean;
  const inCond: FilterCondition = { field, operator: 'in', value: sel.values };
  const emptyCond: FilterCondition = { field, operator: 'empty' };
  const item: FilterTree['items'][number] =
    sel.values.length && sel.blanks ? { op: 'or', items: [inCond, emptyCond] } : sel.values.length ? inCond : emptyCond;
  return clean ? { ...clean, items: [...clean.items, item] } : { op: 'and', items: [item] };
}
