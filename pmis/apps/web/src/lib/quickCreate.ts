import { useMemo, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { useRegisterDefs } from '@/api/registers';
import { loadPref, savePref } from './localPref';
import type { TFunction } from 'i18next';
import type { Me, RegisterRecord } from '@/api/types';
import { isAdmin } from '@/lib/perm';
import type { RecRef } from '@/lib/recordMemory';

interface QuickCreateItem { key: string; to: string; label: string }

/**
 * UX-1: the record the person is looking at, read from the address (a site page) and the record memory the sidebar already keeps. Null when the page is
 * not a site the memory knows. Only the New message form takes a prefill today (the subject); the other create pages open as before.
 */
export function siteContext(pathname: string, recent: readonly RecRef[]): { code: string; name: string } | null {
  const id = /^\/sites\/([^/]+)/.exec(pathname)?.[1];
  if (!id || id === 'new') return null;
  const r = recent.find((x) => x.id === id);
  return r ? { code: r.code, name: r.name } : null;
}

/** What the + of the top bar and the command bar offer to start: the same list and the same rights, read from the menu the person is allowed. */
export function quickCreateItems(me: Me | undefined, allowed: Set<string>, t: TFunction, site?: { code: string; name: string } | null): QuickCreateItem[] {
  const canSite = isAdmin(me) || !!me?.effective.grants.some((g) => g.module_key === 'sites' && (g.action as string) === 'create');
  return [
    canSite ? { key: 'site', to: '/sites/new', label: t('top.qc_site') } : null,
    allowed.has('status_updates') ? { key: 'status', to: '/status-updates', label: t('top.qc_status') } : null,
    allowed.has('messages') ? { key: 'message', to: site ? `/messages?new=1&subject=${encodeURIComponent(`${site.code} ${site.name}`.trim())}` : '/messages', label: site ? `${t('top.qc_message')} · ${site.code}` : t('top.qc_message') } : null,
    allowed.has('absence') ? { key: 'absence', to: '/absence', label: t('top.qc_absence') } : null,
  ].filter((x): x is QuickCreateItem => x !== null);
}

/**
 * UX-1: which claim commands the command bar may show for the record the person is on. The same rule as the record drawer: Claim only for a person the server
 * allows to review or approve, on a group level nobody has claimed yet; Release only for the person who holds the claim. No record loaded, none shown.
 */
export function recordClaimOps(record: RegisterRecord | undefined, meId: string | undefined): ('claim' | 'release')[] {
  if (!record) return [];
  const can = (a: string) => !!record.allowed_actions?.includes(a as never);
  const by = record.ball_in_court?.claimed_by;
  const ops: ('claim' | 'release')[] = [];
  if ((can('review') || can('approve')) && !by && (record.ball_in_court?.holders.length ?? 0) > 1) ops.push('claim');
  if (by && meId !== undefined && by.id === meId) ops.push('release');
  return ops;
}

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

export type CreateEntry = { key: string; to: string; label: string };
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
    label: t('top.qc_register', { name: (ar ? d.name_ar || d.name_en : d.name_en) }),
  })), [list, allowedKey, recents, ar, t]); // eslint-disable-line react-hooks/exhaustive-deps
}
