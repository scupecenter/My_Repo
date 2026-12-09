import { useSyncExternalStore } from 'react';

/**
 * UX-14 (0.15.1940): the last-known `loading` section of ui.features, kept here so the shared loading pieces
 * (CountUp, States) work in any render - a screen without the settings query, a test without a provider - and never
 * crash for want of a query client. The seed below is the migration default until the first read lands;
 * api/uiFeatures.ts refreshes the snapshot on every successful read and save of /settings/ui-features.
 */
export interface LoadingPolishSection { enabled?: boolean; level?: 'full' | 'subtle' }

let current: LoadingPolishSection = { enabled: true, level: 'full' };
const listeners = new Set<() => void>();

export function setLoadingPolish(l: LoadingPolishSection | null | undefined) {
  current = { enabled: l?.enabled !== false, level: l?.level === 'subtle' ? 'subtle' : 'full' };
  for (const fn of listeners) fn();
}

/** The effective polish: enabled, the count-up length and whether the shimmer sweep runs. */
export function loadingPolish(): { enabled: boolean; countUpMs: number; shimmer: boolean } {
  const on = current.enabled !== false;
  const full = current.level !== 'subtle';
  return { enabled: on, countUpMs: full ? 600 : 300, shimmer: on && full };
}

export function useLoadingPolish(): { enabled: boolean; countUpMs: number; shimmer: boolean } {
  useSyncExternalStore(
    (fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
    () => current,
  );
  return loadingPolish();
}
