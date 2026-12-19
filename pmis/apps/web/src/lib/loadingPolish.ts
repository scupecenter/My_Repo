import { useSyncExternalStore } from 'react';

/**
 * UX-14 (0.15.1940): the last-known `loading` section of ui.features, kept here so the shared loading pieces
 * (CountUp, States) work in any render - a screen without the settings query, a test without a provider - and never
 * crash for want of a query client. The seed below is the migration default until the first read lands;
 * api/uiFeatures.ts refreshes the snapshot on every successful read and save of /settings/ui-features.
 */
export interface LoadingPolishSection { enabled?: boolean; level?: 'full' | 'subtle'; count_up?: boolean; skeleton?: boolean; charts?: boolean; count_up_ms?: number }

let current: LoadingPolishSection = { enabled: true, level: 'full', count_up: true, skeleton: true, charts: true, count_up_ms: 600 };
const listeners = new Set<() => void>();

export function setLoadingPolish(l: LoadingPolishSection | null | undefined) {
  const ms = l?.count_up_ms;
  current = { enabled: l?.enabled !== false, level: l?.level === 'subtle' ? 'subtle' : 'full', count_up: l?.count_up !== false, skeleton: l?.skeleton !== false, charts: l?.charts !== false, count_up_ms: typeof ms === 'number' && Number.isFinite(ms) ? Math.min(2000, Math.max(100, Math.round(ms))) : 600 };
  for (const fn of listeners) fn();
}

export interface LoadingPolish { enabled: boolean; countUp: boolean; skeleton: boolean; charts: boolean; subtle: boolean; countUpMs: number; shimmer: boolean }

/**
 * The effective polish. `enabled` is the master switch; countUp, skeleton and charts are each on only when the master is on AND their own switch is on
 * (0.15.2040). The count-up length is count_up_ms at level full and half of it at level subtle. The reduced-motion choice is applied by the callers.
 */
export function loadingPolish(): LoadingPolish {
  const on = current.enabled !== false;
  const full = current.level !== 'subtle';
  const ms = current.count_up_ms ?? 600;
  return { enabled: on, countUp: on && current.count_up !== false, skeleton: on && current.skeleton !== false, charts: on && current.charts !== false, subtle: !full, countUpMs: full ? ms : Math.round(ms / 2), shimmer: on && full };
}

export function useLoadingPolish(): LoadingPolish {
  useSyncExternalStore(
    (fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
    () => current,
  );
  return loadingPolish();
}
