import { savedAppearance } from './appearance';
import { setAppearancePref } from './toggles';

/**
 * The motion preference (item 2): `auto` follows the operating system, `reduced` turns every transition and animation off.
 * UX-13 phase 5: the choice is the `motion` dimension of the appearance frame (own choice, else the organization default), saved to the profile when the
 * person changes it. The old browser key `pmis.motion` is still written alongside (dual-write during the migration window, so a rollback keeps working)
 * and still read as a fallback: it carries no user id, so it is never moved or deleted automatically on a shared browser - `reduced` from either source
 * is honored (the safe direction for an accessibility setting).
 */
export type MotionPref = 'auto' | 'reduced';
export const MOTION_KEY = 'pmis.motion';

export function currentMotion(): MotionPref {
  if (savedAppearance().motion === 'reduced') return 'reduced';
  try { if (localStorage.getItem(MOTION_KEY) === 'reduced') return 'reduced'; } catch { /* storage blocked */ }
  return 'auto';
}

/** Applies the choice on the page (`data-motion`, which styles/motion.css reads). With `save`, keeps it: this browser's key and the profile. */
export function applyMotion(p: MotionPref, save = false) {
  if (p === 'reduced') document.documentElement.setAttribute('data-motion', 'reduced');
  else document.documentElement.removeAttribute('data-motion');
  if (save) {
    try { localStorage.setItem(MOTION_KEY, p); } catch { /* storage blocked */ }
    setAppearancePref('motion', p === 'reduced' ? 'reduced' : 'full');
  }
}

/** True when animation should be avoided now (the user's choice or the system setting). Charts and maps ask this. */
export function motionReduced(): boolean {
  if (currentMotion() === 'reduced') return true;
  if (typeof document !== 'undefined' && document.documentElement.getAttribute('data-motion') === 'reduced') return true;
  return typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}
