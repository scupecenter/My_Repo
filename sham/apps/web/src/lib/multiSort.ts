/** Multi-column sort for grids (N-083). Pure helpers: a key list, a comparator, and the header-menu toggle. */
export type SortKey = { ord: number; dir: 'asc' | 'desc' };

/** Plain click on a sort item replaces the list; "then by" appends or flips the column already in it. Max 4 keys. */
export function applySort(keys: SortKey[], next: SortKey, add: boolean): SortKey[] {
  if (!add) return [next];
  const at = keys.findIndex((k) => k.ord === next.ord);
  if (at >= 0) return keys.map((k, i) => (i === at ? next : k));
  return [...keys, next].slice(0, 4);
}

export function removeSort(keys: SortKey[], ord: number): SortKey[] {
  return keys.filter((k) => k.ord !== ord);
}

/** Position of a column in the list (1-based) or 0. */
export const sortRank = (keys: SortKey[], ord: number): number => keys.findIndex((k) => k.ord === ord) + 1;

/** Compare two rows by the keys in order; blanks last whatever the direction; pinned rows first. */
export function compareRows<T>(keys: SortKey[], value: (ord: number, item: T) => string, numeric: (s: string) => number | null, pinned?: (item: T) => boolean) {
  return (a: T, b: T): number => {
    if (pinned) { const pa = pinned(a), pb = pinned(b); if (pa !== pb) return pa ? -1 : 1; }
    for (const k of keys) {
      const va = value(k.ord, a), vb = value(k.ord, b);
      if (va === vb) continue;
      if (va === '') return 1;
      if (vb === '') return -1;
      const mul = k.dir === 'asc' ? 1 : -1;
      const na = numeric(va), nb = numeric(vb);
      const c = na !== null && nb !== null ? na - nb : va.localeCompare(vb, undefined, { numeric: true });
      if (c !== 0) return c * mul;
    }
    return 0;
  };
}
