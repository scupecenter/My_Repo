import type { RegisterGroup } from '@/api/registers';
import { sortKeyOf } from './registerSort';

/**
 * XL-7 (spec docs/plans/specs/register-row-grouping.md): row grouping of the register grid. The group keys live in the URL (`grp`, up to two
 * columns), the list is sorted by them first (server side), and the grid draws a header where the group changes. Counts and subtotals come from the
 * server (`records/groups`), so a group header never counts only the loaded page.
 */
export const MAX_GROUP_LEVELS = 2;

export const parseGroup = (s: string): string[] => [...new Set(s.split(',').map((x) => x.trim()).filter(Boolean))].slice(0, MAX_GROUP_LEVELS);
export const formatGroup = (keys: string[]): string => keys.join(',');

/** The server key a grid column groups by, or '' when it cannot be grouped. Text, list and date fields and the site, type and state columns:
 * the cell text of these is the group value, so a row lands in the header the server counted (numbers and timestamps are left out). */
export function groupKeyOf(id: string, fieldType?: string, multiple?: boolean): string {
  if (id.startsWith('f:') && fieldType === 'number') return '';
  return sortKeyOf(id, fieldType, multiple);
}

/** The sort the list is asked for: the group keys first, then the person's own keys (max 4 in all, a group key is not repeated). */
export function groupedSort(group: string[], own: { col: string; dir: 'asc' | 'desc' }[]): string {
  const rest = own.filter((k) => !group.includes(k.col));
  return [...group.map((g) => `${g}.asc`), ...rest.map((k) => `${k.col}.${k.dir}`)].slice(0, 4).join(',');
}

type Row = { site_code?: string | null; record_type?: string | null; state?: string; data?: unknown };
/** The group value of a row for a server key; blank is null, like the server's blanks group. */
export function rowGroupValue(r: Row, key: string, monthKeys?: ReadonlySet<string>): string | null {
  const raw = key === 'site_code' ? r.site_code : key === 'record_type' ? r.record_type : key === 'state' ? r.state : (r.data as Record<string, unknown> | null | undefined)?.[key];
  if (raw === null || raw === undefined || raw === '') return null;
  const v = String(raw);
  // a date column grouped by month (`gb=month`): the server's `YYYY-MM`
  return monthKeys?.has(key) ? v.slice(0, 7) : v;
}

/** True when two rows sit in the same (innermost) group: a range selection may extend from one to the other only then, so a range never
 * crosses a group header or reaches rows of a folded group. */
export const sameGroup = (a: Row, b: Row, keys: string[], monthKeys?: ReadonlySet<string>): boolean => keys.every((k) => rowGroupValue(a, k, monthKeys) === rowGroupValue(b, k, monthKeys));

export const pathKey = (path: (string | null)[]): string => JSON.stringify(path);

export type GroupEntry<T> =
  | { kind: 'head'; level: number; path: (string | null)[]; key: string; group?: RegisterGroup; reached: boolean; open: boolean }
  | { kind: 'row'; row: T; index: number };

/** The rows with a header wherever a group starts. `closed` holds the path keys the person folded; a folded group keeps its header and hides its rows.
 * With more pages to load, the groups the loaded rows have not reached yet follow as folded headers (their count and subtotals come from the
 * server), so the whole list of groups is visible from the first page. */
export function buildGroupEntries<T extends Row>(rows: T[], keys: string[], groups: RegisterGroup[] | undefined, closed: Set<string>, hasMore: boolean, monthKeys?: ReadonlySet<string>): GroupEntry<T>[] {
  const out: GroupEntry<T>[] = [];
  const find = (path: (string | null)[]): RegisterGroup | undefined => {
    const top = groups?.find((g) => g.value === path[0]);
    return path.length === 1 ? top : top?.children?.find((c) => c.value === path[1]);
  };
  const seen = new Set<string>();
  let cur: (string | null)[] | null = null;
  rows.forEach((r, index) => {
    const vals = keys.map((k) => rowGroupValue(r, k, monthKeys));
    for (let level = 0; level < keys.length; level++) {
      const path = vals.slice(0, level + 1);
      if (cur && pathKey(cur.slice(0, level + 1)) === pathKey(path)) continue;
      const k = pathKey(path);
      if (level === 0) seen.add(k);
      out.push({ kind: 'head', level, path, key: k, group: find(path), reached: true, open: !closed.has(k) });
    }
    cur = vals;
    const hidden = vals.some((_, level) => closed.has(pathKey(vals.slice(0, level + 1))));
    if (!hidden) out.push({ kind: 'row', row: r, index });
  });
  if (hasMore && groups) {
    for (const g of groups) {
      const k = pathKey([g.value]);
      if (!seen.has(k)) out.push({ kind: 'head', level: 0, path: [g.value], key: k, group: g, reached: false, open: false });
    }
  }
  return out;
}
