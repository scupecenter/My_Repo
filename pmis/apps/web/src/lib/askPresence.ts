import { loadPref, savePref } from './localPref';

/**
 * Ask presence preferences (QAL-14/15/18/19/21): how the one Ask entry shows
 * itself for this person — full (labelled header + one restricted mobile
 * entry), contextual only, commands only (Ctrl/Cmd+Shift+K and the palette),
 * or hidden — plus the anchored panel side/width and the surfaces the person
 * excludes. Personal view prefs only: they can hide an entry, never grant a
 * capability, and an administrator hiding Ask (ask.features / experience)
 * always wins over these.
 */
export type AskShowMode = 'full' | 'contextual' | 'commands' | 'hidden';
export interface AskPresencePrefs {
  show: AskShowMode;
  panelSide: 'end' | 'start';
  panelWidth: number;
  mobileEntry: 'fab' | 'hidden';
  excludedSurfaces: string[];
}
export const ASK_SURFACES = ['connect', 'reports', 'records', 'tables', 'centres'] as const;
export const ASK_PANEL_MIN = 360;
export const ASK_PANEL_MAX = 560;
const KEY = 'sham.askPresence';
export const DEFAULT_ASK_PRESENCE: AskPresencePrefs = {
  show: 'full', panelSide: 'end', panelWidth: 460, mobileEntry: 'fab', excludedSurfaces: [],
};
export function clampPanelWidth(w: number): number {
  if (!Number.isFinite(w)) return DEFAULT_ASK_PRESENCE.panelWidth;
  return Math.min(ASK_PANEL_MAX, Math.max(ASK_PANEL_MIN, Math.round(w)));
}
export function normalizeAskPresence(raw: Partial<AskPresencePrefs> | null | undefined): AskPresencePrefs {
  const p = raw ?? {};
  return {
    show: (['full', 'contextual', 'commands', 'hidden'] as const).includes(p.show as AskShowMode) ? (p.show as AskShowMode) : 'full',
    panelSide: p.panelSide === 'start' ? 'start' : 'end',
    panelWidth: clampPanelWidth(Number(p.panelWidth)),
    mobileEntry: p.mobileEntry === 'hidden' ? 'hidden' : 'fab',
    excludedSurfaces: Array.isArray(p.excludedSurfaces)
      ? [...new Set(p.excludedSurfaces.filter((s) => (ASK_SURFACES as readonly string[]).includes(s)))]
      : [],
  };
}
export function loadAskPresence(): AskPresencePrefs {
  return normalizeAskPresence(loadPref<Partial<AskPresencePrefs>>(KEY, {}));
}
export function saveAskPresence(p: AskPresencePrefs): AskPresencePrefs {
  const next = normalizeAskPresence(p);
  savePref(KEY, next);
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('ask:presence', { detail: next }));
  return next;
}
/** True when this surface is excluded by the person, or Ask is hidden entirely. */
export function isAskExcluded(p: AskPresencePrefs, surface: string): boolean {
  return p.show === 'hidden' || p.excludedSurfaces.includes(surface);
}
