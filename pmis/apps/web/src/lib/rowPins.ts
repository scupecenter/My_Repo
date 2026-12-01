import { useCallback, useEffect, useMemo, useState } from 'react';
import { loadPref, savePref } from './localPref';

/**
 * Pinned rows (PIN-7): a person pins a task on My Work or a site row on the Daily Plan and it stays at the top of its section.
 * Reuses the right-click "Pin row to top" of N-083 (a row with data-pinnable + data-pin-code dispatches the `row-pin` event),
 * but keeps the pins in this browser so they survive a reload. Display only: no data, no permission, no server call.
 */
const key = (screen: string) => `pmis.rowpins.${screen}`;

export const getRowPins = (screen: string): string[] => loadPref<string[]>(key(screen), []).filter((x) => typeof x === 'string');

export function toggleRowPin(screen: string, code: string): string[] {
  const cur = new Set(getRowPins(screen));
  if (cur.has(code)) cur.delete(code); else cur.add(code);
  const next = [...cur];
  savePref(key(screen), next);
  return next;
}

/** Stable partition: the pinned rows first in their current order, then the rest. */
export function pinnedFirst<T>(rows: T[], codeOf: (row: T) => string, pins: ReadonlySet<string>): T[] {
  if (pins.size === 0) return rows;
  const top: T[] = [];
  const rest: T[] = [];
  for (const r of rows) (pins.has(codeOf(r)) ? top : rest).push(r);
  return [...top, ...rest];
}

export interface RowPins {
  pins: ReadonlySet<string>;
  toggle: (code: string) => void;
  order: <T>(rows: T[], codeOf: (row: T) => string) => T[];
}

/**
 * Holds one screen's pins and answers pinned-first ordering. `on` is the "On this device" switch (ui.extra pinned_tasks):
 * off means no pins are applied and the rows render untouched. Listens to the shared `row-pin` event so the right-click
 * menu and the on-row pin button stay in sync.
 */
export function useRowPins(screen: string, on: boolean): RowPins {
  const [state, setState] = useState<{ screen: string; list: string[] }>(() => ({ screen, list: getRowPins(screen) }));
  const list = state.screen === screen ? state.list : getRowPins(screen);
  useEffect(() => {
    const onPin = (e: Event) => setState({ screen, list: toggleRowPin(screen, String((e as CustomEvent<string>).detail ?? '')) });
    window.addEventListener('row-pin', onPin);
    return () => window.removeEventListener('row-pin', onPin);
  }, [screen]);
  const toggle = useCallback((code: string) => setState({ screen, list: toggleRowPin(screen, code) }), [screen]);
  const pins = useMemo(() => new Set(on ? list : []), [on, list]);
  const order = useCallback(<T,>(rows: T[], codeOf: (row: T) => string): T[] => pinnedFirst(rows, codeOf, pins), [pins]);
  return { pins, toggle, order };
}
