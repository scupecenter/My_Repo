/** Grid Excel features, batch 1 (0.15.1373): the multi-column sort of the register grid. The keys live in the URL (`sort`) and go to the server; paging follows them (the server cursor carries an offset). */
export type RegSortKey = { col: string; dir: 'asc' | 'desc' };

export const parseSort = (s: string): RegSortKey[] =>
  !s ? [] : s.split(',').map((p) => {
    const i = p.lastIndexOf('.');
    return { col: p.slice(0, i), dir: (p.slice(i + 1) === 'desc' ? 'desc' : 'asc') as 'asc' | 'desc' };
  }).filter((k) => !!k.col);

export const formatSort = (keys: RegSortKey[]): string => keys.map((k) => `${k.col}.${k.dir}`).join(',');

/** A plain pick replaces the list; "then by" appends the column or flips the one already in the list. Max 4 keys (the server limit). */
export function applyRegSort(keys: RegSortKey[], col: string, dir: 'asc' | 'desc', add: boolean): RegSortKey[] {
  if (!add) return [{ col, dir }];
  const at = keys.findIndex((k) => k.col === col);
  if (at >= 0) return keys.map((k, i) => (i === at ? { col, dir } : k));
  return [...keys, { col, dir }].slice(0, 4);
}

/** Position of a column in the sort (1-based) or 0. */
export const sortRankOf = (keys: RegSortKey[], col: string): number => keys.findIndex((k) => k.col === col) + 1;

/** The grid column id to the server sort key; '' when the column cannot be sorted (row number, region, the ball, a multi-value field). */
export function sortKeyOf(id: string, fieldType?: string, multiple?: boolean): string {
  if (id === 'site') return 'site_code';
  if (id === 'type') return 'record_type';
  if (id === 'state') return 'state';
  if (id.startsWith('f:') && !multiple && ['text', 'number', 'date', 'list', 'computed'].includes(fieldType ?? '')) return id.slice(2); // XL-6 e2: a computed column sorts and checklists like the number it stores
  return '';
}
