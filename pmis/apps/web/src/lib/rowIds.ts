import { useRef } from 'react';

/**
 * Stable client-side row identities for editable lists that can delete or
 * reorder rows (SKILLS-FIX-20261218-15). Index keys make React reuse the DOM
 * node (and any focus/uncontrolled state) of a deleted or moved row for the
 * row that takes its place. The ids live beside the list, never in the data:
 * call removeAt/moveAt in the same handler that deletes or moves the row, and
 * appends are picked up by the length sync on the next render.
 */
let seq = 0;
const newRowId = () => `row-${(seq += 1)}-${Math.random().toString(36).slice(2, 8)}`;

export function useRowIds(length: number) {
  const ref = useRef<string[]>([]);
  while (ref.current.length < length) ref.current.push(newRowId());
  if (ref.current.length > length) ref.current.length = length;
  return {
    ids: ref.current,
    removeAt: (i: number) => { ref.current.splice(i, 1); },
    moveAt: (i: number, d: number) => {
      const j = i + d;
      if (j < 0 || j >= ref.current.length) return;
      [ref.current[i], ref.current[j]] = [ref.current[j]!, ref.current[i]!];
    },
    insertAt: (i: number) => { ref.current.splice(i, 0, newRowId()); },
  };
}

/** The same stable identities for nested editable lists (one list per parent
 *  row): idsFor(parentKey, length) on render, removeAt/insertAt in the
 *  handler that deletes or inserts a nested row. */
export function useNestedRowIds() {
  const ref = useRef<Map<string, string[]>>(new Map());
  const listFor = (key: string, length: number) => {
    let ids = ref.current.get(key);
    if (!ids) { ids = []; ref.current.set(key, ids); }
    while (ids.length < length) ids.push(newRowId());
    if (ids.length > length) ids.length = length;
    return ids;
  };
  return {
    idsFor: listFor,
    removeAt: (key: string, i: number) => { ref.current.get(key)?.splice(i, 1); },
    insertAt: (key: string, i: number) => { ref.current.get(key)?.splice(i, 0, newRowId()); },
  };
}
