import { useSyncExternalStore } from 'react';
import { loadPref } from './localPref';

/**
 * Item 5: pinned and recently opened records (sites), and "changed since your last visit". UX-13 phase 3: kept on the server per user (`records` of GET /me/memory), so it follows the user to another device.
 * Phase 6 hardening (shared-browser isolation): the live state is server-backed only. The unscoped legacy keys `pmis.records.*` are never read for state and never
 * written here: they carry no user id, so before the person confirms on this browser that the data is theirs (phase 6) reading or writing them would expose one
 * account's records to another account on the same browser. They wait, untouched, for the explicit migration choice (exportRecordMemory is its only reader);
 * deletion stays a separate deferred decision. A record keeps a signature of what the person saw when it was last open; the sidebar compares it with the live record
 * and shows a dot when status, milestone, late or waiting counts, data gaps or locks differ. Nothing here widens access: the sidebar reads the same site endpoint the Site page uses.
 */
export type RecRef = { kind: 'site'; id: string; code: string; name: string; path: string };
type Memory = { pins: RecRef[]; recent: RecRef[]; seen: Record<string, string> };

const K = { pins: 'pmis.records.pins', recent: 'pmis.records.recent', seen: 'pmis.records.seen' };
export const RECENT_RECORDS_MAX = 6;
export const PINNED_RECORDS_MAX = 8;
/** 0.15.849 (B-025): the live cap, the setting ui.features records.recent_max (RECENT_RECORDS_MAX until it loads). */
let recentMax = RECENT_RECORDS_MAX;
export function setRecentRecordsMax(n: number): void {
  const v = Math.max(1, Math.min(50, Math.floor(n) || RECENT_RECORDS_MAX));
  if (v === recentMax) return;
  recentMax = v;
  if (mem.recent.length > recentMax) commit({ ...mem, recent: mem.recent.slice(0, recentMax) });
}
const SEEN_MAX = 60;

/** Reads the legacy browser keys directly. Used ONLY by exportRecordMemory for the explicit migration choice - never for live state. */
const read = (): Memory => ({ pins: loadPref<RecRef[]>(K.pins, []), recent: loadPref<RecRef[]>(K.recent, []), seen: loadPref<Record<string, string>>(K.seen, {}) });
/** Live state starts empty; the signed-in shell hydrates the server memory (the only source) over it. */
let mem: Memory = { pins: [], recent: [], seen: {} };
const subs = new Set<() => void>();
/** UX-13 phase 3: set by the signed-in shell; called with the memory after every change so it is kept on the server (per user). Until it is set (signed out, or the memory has not loaded yet) a change stays in memory only. */
let persist: ((m: Memory) => void) | null = null;
export function setRecordMemoryPersist(fn: ((m: Memory) => void) | null): void { persist = fn; }
const commit = (next: Memory, remote = true) => {
  mem = next;
  // No write to the legacy keys: they are frozen until the explicit migration choice (and a later cleanup decision).
  subs.forEach((f) => f());
  if (remote) persist?.(next);
};
const isRef = (r: unknown): r is RecRef => !!r && typeof r === 'object' && (r as RecRef).kind === 'site' && typeof (r as RecRef).id === 'string' && typeof (r as RecRef).path === 'string';
/** The memory as the server stores it (`records`); null when this browser holds nothing. */
export function exportRecordMemory(): Memory | null { const m = read(); return m.pins.length || m.recent.length || Object.keys(m.seen).length ? m : null; }
/** Takes the server's memory as the truth (cleaned: only well-formed records), without sending it back. */
export function hydrateRecordMemory(raw: unknown): void {
  if (!raw || typeof raw !== 'object') return;
  const r = raw as Partial<Memory>;
  const seen = r.seen && typeof r.seen === 'object' && !Array.isArray(r.seen) ? Object.fromEntries(Object.entries(r.seen).filter(([, v]) => typeof v === 'string')) : {};
  commit({ pins: (Array.isArray(r.pins) ? r.pins : []).filter(isRef).slice(0, PINNED_RECORDS_MAX), recent: (Array.isArray(r.recent) ? r.recent : []).filter(isRef).slice(0, recentMax), seen }, false);
}

/** What the person would notice on a site: change any part and the dot shows. Pure. */
export function siteSignature(s: { overall_status?: string; current_milestone?: string | null; late_task_count?: number; waiting_approval_count?: number; data_gaps?: number; workflow_locks?: boolean }): string {
  return [s.overall_status ?? '', s.current_milestone ?? '', s.late_task_count ?? 0, s.waiting_approval_count ?? 0, s.data_gaps ?? 0, s.workflow_locks === false ? 'u' : 'l'].join('|');
}

/** Open a record: moves it to the top of the recent list and remembers what it looked like. */
export function visitRecord(ref: RecRef, signature: string): void {
  if (mem.seen[ref.id] === signature && mem.recent[0]?.id === ref.id && mem.recent[0].name === ref.name) return;
  const recent = [ref, ...mem.recent.filter((r) => r.id !== ref.id)].slice(0, recentMax);
  const pins = mem.pins.map((p) => (p.id === ref.id ? ref : p));
  const keep = new Set([...recent, ...pins].map((r) => r.id));
  const seen = Object.fromEntries(Object.entries({ ...mem.seen, [ref.id]: signature }).filter(([k]) => keep.has(k)).slice(-SEEN_MAX));
  commit({ pins, recent, seen });
}

export function togglePinRecord(ref: RecRef, signature: string): void {
  const on = mem.pins.some((p) => p.id === ref.id);
  if (on) return commit({ ...mem, pins: mem.pins.filter((p) => p.id !== ref.id) });
  if (mem.pins.length >= PINNED_RECORDS_MAX) return;
  commit({ ...mem, pins: [...mem.pins, ref], seen: { ...mem.seen, [ref.id]: mem.seen[ref.id] ?? signature } });
}

/**
 * ENG pin item 2: the pin itself lives in the profile (pin list, key rec.site.<id>) so it follows the person to every device; this keeps the browser's copy
 * (name, path and what the person last saw, for the changed dot) in step. Idempotent: pinned or not, whatever it was.
 */
export function setRecordPinned(ref: RecRef, signature: string, on: boolean): void {
  const has = mem.pins.some((p) => p.id === ref.id);
  if (on === has) return;
  if (!on) return commit({ ...mem, pins: mem.pins.filter((p) => p.id !== ref.id) });
  commit({ ...mem, pins: [...mem.pins, ref], seen: { ...mem.seen, [ref.id]: mem.seen[ref.id] ?? signature } });
}

export function clearRecentRecords(): void { commit({ ...mem, recent: [] }); }

/** Test helper: start from a clean memory. */
export function resetRecordMemory(): void { commit({ pins: [], recent: [], seen: {} }); }

const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
export const useRecordMemory = (): Memory => useSyncExternalStore(subscribe, () => mem);
export const recordChanged = (m: Memory, id: string, live: string): boolean => id in m.seen && m.seen[id] !== live;
