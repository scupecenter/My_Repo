import { useSyncExternalStore } from 'react';
import type { RuleKind } from './condFormat';
import type { RegisterField } from '@/api/types';
import { fieldLabel } from '@/components/RegisterFields';

/**
 * TA-8 follow-up: the catalogue of tables and their columns, for the Settings editor of the default formatting rules. Nothing is written twice:
 *  - a table with a fixed key and fixed columns registers them once at module load (`registerTable`) and builds its own formatting columns from the same entry;
 *  - a table with a run-time key (or run-time kinds) is recorded when it is shown (`recordTable`, kept in this browser);
 *  - registers are read from their field definitions (`registerFormatCols`), also used by the register list itself.
 */
export type CatCol = { id: string; label: string; kind: RuleKind; options?: { value: string; label: string }[] };
export type CatEntry = { screen: string; title?: string; cols: CatCol[] };

type StaticCol = { id: string; labelKey: string; kind?: RuleKind };
const statics = new Map<string, { titleKey?: string; cols: StaticCol[] }>();

/** Module load: a table with fixed columns. `labelKey` is the i18n key of the column header. */
export function registerTable(screen: string, def: { titleKey?: string; cols: StaticCol[] }): void { statics.set(screen, def); }

/** The formatting columns of a registered table, in the table's own language (the table uses these, so the editor and the table cannot differ). */
export function staticFormatCols(screen: string, t: (k: string) => string): CatCol[] {
  return (statics.get(screen)?.cols ?? []).map((c) => ({ id: c.id, label: t(c.labelKey), kind: c.kind ?? 'text' }));
}

const KEY = 'pmis.tablecat';
type Rec = Record<string, CatEntry>;
let cache: Rec | null = null;
const subs = new Set<() => void>();
const read = (): Rec => {
  if (cache) return cache;
  try { cache = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Rec; } catch { cache = {}; }
  if (!cache || typeof cache !== 'object') cache = {};
  return cache;
};

/** Run time: a table that was shown records its screen key and columns (only when they changed). */
export function recordTable(screen: string, cols: CatCol[]): void {
  if (!screen || !cols.length) return;
  const cur = read();
  const next: CatEntry = { screen, cols: cols.map((c) => ({ id: c.id, label: c.label, kind: c.kind, ...(c.options ? { options: c.options } : {}) })) };
  if (JSON.stringify(cur[screen]) === JSON.stringify(next)) return;
  cache = { ...cur, [screen]: next };
  try { localStorage.setItem(KEY, JSON.stringify(cache)); } catch { /* storage full or off: the entry stays for this page only */ }
  subs.forEach((f) => f());
}

const snapshot = () => read();
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
/** The tables recorded in this browser (a stable object until something is recorded). */
export const useRecordedTables = (): Rec => useSyncExternalStore(subscribe, snapshot, snapshot);

/** The screen keys that were registered at module load, with the title key. */
export const registeredScreens = (): { screen: string; titleKey?: string }[] => [...statics.entries()].map(([screen, d]) => ({ screen, titleKey: d.titleKey }));

const fmtKind = (ty: string): RuleKind => (ty === 'number' || ty === 'percentage' ? 'number' : ty === 'date' ? 'date' : ty === 'list' || ty === 'yes_no' ? 'list' : 'text');
/** The columns a rule can look at in a register list: the fields shown in the list, with their kind and list options. */
export function registerFormatCols(fields: RegisterField[], lang: string): CatCol[] {
  return fields.filter((x) => x.in_list).map((c) => ({
    id: `f:${c.code}`, label: fieldLabel(c, lang), kind: fmtKind(c.type),
    ...(c.type === 'list' && c.options?.length ? { options: c.options.map((o) => ({ value: o.value, label: (lang === 'ar' && o.label_ar) || o.label_en })) } : {}),
  }));
}
