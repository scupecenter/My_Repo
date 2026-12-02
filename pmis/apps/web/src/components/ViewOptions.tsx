import { useState } from 'react';
import { loadPref, savePref } from '@/lib/localPref';

/**
 * Unification 2, calendars/timelines and maps batch: the layout choice every shared view offers (the calendar's month/week/day/agenda, the
 * Gantt's timeline/network, the map's map/list) is kept per screen on this device, like the board card fields and lanes of the boards batch.
 * Presentation only: the items, the dates and what a person may open or move do not change, and every view opens exactly as it did until the
 * person picks another layout once. A `null` key keeps the choice uncontrolled (today's behaviour), so callers opt in one screen at a time.
 */
export function useKeptChoice<T extends string>(storeKey: string | null, options: readonly T[], fallback: T): [T, (v: T) => void] {
  const [raw, setRaw] = useState<string>(() => (storeKey ? loadPref<string>(storeKey, '') : ''));
  const view = storeKey && (options as readonly string[]).includes(raw) ? (raw as T) : fallback;
  const pick = (v: T) => {
    if (storeKey) { setRaw(v); savePref(storeKey, v); }
  };
  return [view, pick];
}

/** The kept layout of a shared view: `screen` names the screen (`sites`, `my-work`, `register:<key>`...); `null` keeps the view uncontrolled. */
export function useViewChoice<T extends string>(family: 'cal' | 'gantt' | 'map', screen: string | undefined, options: readonly T[], fallback: T): [T | undefined, ((v: T) => void) | undefined] {
  const [view, pick] = useKeptChoice(screen ? `view-${family}:${screen}` : null, options, fallback);
  return screen ? [view, pick] : [undefined, undefined];
}
