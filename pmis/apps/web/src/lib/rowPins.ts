import { useCallback, useEffect, useMemo, useRef } from 'react';
import { usePinList } from '@/api/pins';
import { PIN_MAX, planPinKey, taskPinKey } from './pinKeys';
import { loadPref } from './localPref';

/**
 * Pinned rows (PIN-7): a person pins a task on My Work or a site row on the Daily Plan and it stays at the top of its section.
 * The pins are the person's own (profile ui_prefs.sidebar.pins, the list that also holds site, view, Settings and card pins), so they follow
 * the person to every device. Pins this browser kept before that (localStorage `pmis.rowpins.<screen>`) move into the profile once, then are dropped.
 * Reuses the right-click "Pin row to top" of N-083 (a row with data-pinnable + data-pin-code dispatches the `row-pin` event). No new table, key or grant.
 */
const key = (screen: string) => `pmis.rowpins.${screen}`;
const keyOf = (screen: string, code: string) => (screen === 'my-work' ? taskPinKey(code) : planPinKey(code));

/** The pins an earlier version kept in this browser. */
export const getRowPins = (screen: string): string[] => loadPref<string[]>(key(screen), []).filter((x) => typeof x === 'string');
const clearLocal = (screen: string) => { try { localStorage.removeItem(key(screen)); } catch { /* ignore */ } };

export interface PinSet { has: (code: string) => boolean; size: number }

/** Stable partition: the pinned rows first in their current order, then the rest. */
export function pinnedFirst<T>(rows: T[], codeOf: (row: T) => string, pins: PinSet): T[] {
  if (pins.size === 0) return rows;
  const top: T[] = [];
  const rest: T[] = [];
  for (const r of rows) (pins.has(codeOf(r)) ? top : rest).push(r);
  return [...top, ...rest];
}

export interface RowPins {
  pins: PinSet;
  toggle: (code: string) => void;
  order: <T>(rows: T[], codeOf: (row: T) => string) => T[];
}

/**
 * Holds one screen's pins and answers pinned-first ordering. `on` is the "Pinned tasks and sites" switch (ui.extra pinned_tasks):
 * off means no pins are applied and the rows render untouched; the pins stay in the profile. A pin on a task that is closed or no longer
 * the person's simply matches no row. The shared list holds at most PIN_MAX entries; a pin past that is ignored.
 */
export function useRowPins(screen: string, on: boolean): RowPins {
  const { pins: keys, setPins, ready, full } = usePinList();
  const prefix = screen === 'my-work' ? 'task.' : 'plan.';
  const mine = useMemo(() => new Set(keys.filter((k) => k.startsWith(prefix))), [keys, prefix]);
  const toggle = useCallback((code: string) => {
    const k = keyOf(screen, code);
    if (keys.includes(k)) setPins(keys.filter((x) => x !== k));
    else if (!full) setPins([...keys, k]);
  }, [keys, setPins, full, screen]);
  useEffect(() => {
    const onPin = (e: Event) => toggle(String((e as CustomEvent<string>).detail ?? ''));
    window.addEventListener('row-pin', onPin);
    return () => window.removeEventListener('row-pin', onPin);
  }, [toggle]);
  // the pins this browser had only locally move into the profile once
  const moved = useRef(false);
  useEffect(() => {
    if (!ready || moved.current) return;
    moved.current = true;
    const local = getRowPins(screen);
    if (!local.length) return;
    const add = local.map((c) => keyOf(screen, c)).filter((k) => !keys.includes(k));
    if (add.length) setPins([...keys, ...add].slice(0, PIN_MAX));
    clearLocal(screen);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);
  const set = useMemo<PinSet>(() => ({ has: (code) => on && mine.has(keyOf(screen, code)), size: on ? mine.size : 0 }), [on, mine, screen]);
  const order = useCallback(<T,>(rows: T[], codeOf: (row: T) => string): T[] => pinnedFirst(rows, codeOf, set), [set]);
  return { pins: set, toggle, order };
}
