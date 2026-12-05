import { useEffect, useState } from 'react';
import { loadPref, savePref } from './localPref';

/**
 * Navigation gadgets (back to top, focus mode, quick-toggle bar, collapse or expand all). They are view choices of this browser,
 * like the menu width, so they are kept locally; Settings > Screens > Interface has one switch for each. Nothing here reads or
 * changes data or permissions.
 */
export const NAV_GADGETS_KEY = 'pmis.nav.gadgets';
export const NAV_GADGET_KEYS = ['back_to_top', 'focus_mode', 'quick_bar', 'collapse_all', 'group_headers', 'site_sections'] as const;
export type NavGadgetKey = (typeof NAV_GADGET_KEYS)[number];
export type NavGadgets = Record<NavGadgetKey, boolean>;
export const NAV_GADGETS_DEFAULT: NavGadgets = { back_to_top: true, focus_mode: true, quick_bar: false, collapse_all: true, group_headers: true, site_sections: true };
const EVENT = 'pmis:nav-gadgets';
const FOCUS_ATTR = 'data-focus';

/** Keeps only the known keys with boolean values; the rest fall back to the defaults. */
export function sanitizeNavGadgets(raw: unknown): NavGadgets {
  const out = { ...NAV_GADGETS_DEFAULT };
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const r = raw as Record<string, unknown>;
  for (const k of NAV_GADGET_KEYS) if (typeof r[k] === 'boolean') out[k] = r[k] as boolean;
  return out;
}
export const loadNavGadgets = (): NavGadgets => sanitizeNavGadgets(loadPref<unknown>(NAV_GADGETS_KEY, null));
export function saveNavGadgets(v: NavGadgets) {
  savePref(NAV_GADGETS_KEY, sanitizeNavGadgets(v));
  window.dispatchEvent(new Event(EVENT));
}

export function useNavGadgets(): [NavGadgets, (patch: Partial<NavGadgets>) => void] {
  const [v, setV] = useState<NavGadgets>(loadNavGadgets);
  useEffect(() => {
    const h = () => setV(loadNavGadgets());
    window.addEventListener(EVENT, h);
    window.addEventListener('storage', h);
    return () => { window.removeEventListener(EVENT, h); window.removeEventListener('storage', h); };
  }, []);
  return [v, (patch) => saveNavGadgets({ ...loadNavGadgets(), ...patch })];
}

/** Focus mode hides the menu and the top bar so the page alone is left. It is not remembered: a new visit starts normal. */
export const isFocusMode = () => typeof document !== 'undefined' && document.documentElement.getAttribute(FOCUS_ATTR) === 'true';
export function setFocusMode(on: boolean) {
  if (on) document.documentElement.setAttribute(FOCUS_ATTR, 'true'); else document.documentElement.removeAttribute(FOCUS_ATTR);
  window.dispatchEvent(new Event(EVENT + ':focus'));
}
export function useFocusMode(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(isFocusMode);
  useEffect(() => {
    const h = () => setOn(isFocusMode());
    window.addEventListener(EVENT + ':focus', h);
    return () => { window.removeEventListener(EVENT + ':focus', h); setFocusMode(false); };
  }, []);
  return [on, setFocusMode];
}

export const SECTIONS_EVENT = EVENT + ':sections';

/** Opens or closes every collapsible section of the page: `details` elements directly, and the collapsible group headers and
 * site sections (N-068) through one broadcast they listen to. Returns how many `details` it changed. */
export function setAllSections(root: ParentNode, open: boolean): number {
  let n = 0;
  root.querySelectorAll('details').forEach((d) => { if (d.open !== open) { d.open = open; n += 1; } });
  window.dispatchEvent(new CustomEvent<boolean>(SECTIONS_EVENT, { detail: open }));
  return n;
}

/** N-068: a component with collapsible groups (board columns, pivot groups, site sections) follows the collapse/expand-all gadget. */
export function useSectionsAll(setOpen: (open: boolean) => void) {
  useEffect(() => {
    const h = (e: Event) => setOpen((e as CustomEvent<boolean>).detail === true);
    window.addEventListener(SECTIONS_EVENT, h);
    return () => window.removeEventListener(SECTIONS_EVENT, h);
  }, [setOpen]);
}
