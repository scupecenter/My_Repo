import { useMemo, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { useRegisterDefs } from '@/api/registers';
import { loadPref, savePref } from './localPref';

/**
 * The "create" entries of the top bar "+" and of the command palette: one per register the person can open (the page check: the register is in their effective menu
 * and the catalogue lists it for them), recently used registers first. Each entry only opens `/registers/<key>?record=new`, the New form of that register page;
 * the page and the server decide again on save. Local to the browser like the other recents (lib/localPref); nothing here widens access.
 */
const KEY = 'pmis.registers.recent';
const MAX = 12;
let mem: string[] = loadPref<string[]>(KEY, []);
const subs = new Set<() => void>();

/** Remember that a register was opened: it moves to the front, no duplicate, at most MAX. */
export function visitRegister(key: string): void {
  if (mem[0] === key) return;
  mem = [key, ...mem.filter((k) => k !== key)].slice(0, MAX);
  savePref(KEY, mem);
  subs.forEach((f) => f());
}
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
export const useRecentRegisters = (): string[] => useSyncExternalStore(subscribe, () => mem, () => mem);

/** Pure: the registers to offer, recents first, then the catalogue order. */
export function orderCreatable<T extends { register_key: string }>(defs: T[], allowed: Set<string>, recents: string[]): T[] {
  const ok = defs.filter((d) => allowed.has(d.register_key));
  const rank = (k: string) => { const i = recents.indexOf(k); return i < 0 ? recents.length : i; };
  return ok.map((d, i) => ({ d, i })).sort((a, b) => rank(a.d.register_key) - rank(b.d.register_key) || a.i - b.i).map((x) => x.d);
}

export type CreateEntry = { key: string; to: string; label: string; name: string };
export function useCreatableRegisters(allowed: Set<string>): CreateEntry[] {
  const { t, i18n } = useTranslation();
  const defs = useRegisterDefs();
  const recents = useRecentRegisters();
  const ar = i18n.language === 'ar';
  const list = defs.data;
  const allowedKey = [...allowed].sort().join('|');
  return useMemo(() => orderCreatable(list ?? [], allowed, recents).map((d) => ({
    key: d.register_key,
    to: `/registers/${d.register_key}?record=new`,
    name: ar ? d.name_ar || d.name_en : d.name_en,
    label: t('top.qc_register', { name: (ar ? d.name_ar || d.name_en : d.name_en) }),
  })), [list, allowedKey, recents, ar, t]); // eslint-disable-line react-hooks/exhaustive-deps
}
