import { savedAppearance } from './appearance';
import { setAppearancePref } from './toggles';
import { legacyConfirmed } from './migrationState';

/**
 * The motion preference (item 2): `auto` follows the operating system, `reduced` turns every transition and animation off.
 * UX-13 phase 5: the choice is the `motion` dimension of the appearance frame (own choice, else the organization default), saved to the profile when the
 * person changes it. The old browser key `pmis.motion` carries no user id, so it is read and written ONLY for an account that confirmed on this browser
 * that the legacy data is theirs (phase 6, lib/migrationState `legacyConfirmed`): for everyone else it is ignored, so one account's choice cannot leak
 * into another account's session on a shared browser. For the confirmed account `reduced` from either source is still honored (the safe direction for an
 * accessibility setting) and the key is still written alongside (dual-write, so a rollback keeps working). It is never moved or deleted automatically.
 */
export type MotionPref = 'auto' | 'reduced';
export const MOTION_KEY = 'pmis.motion';

export function currentMotion(): MotionPref {
  if (savedAppearance().motion === 'reduced') return 'reduced';
  if (legacyConfirmed()) { try { if (localStorage.getItem(MOTION_KEY) === 'reduced') return 'reduced'; } catch { /* storage blocked */ } }
  return 'auto';
}

/** Applies the choice on the page (`data-motion`, which styles/motion.css reads). With `save`, keeps it on the profile; the browser key is written alongside only for an account that confirmed ownership of the legacy keys on this browser. */
export function applyMotion(p: MotionPref, save = false) {
  if (p === 'reduced') document.documentElement.setAttribute('data-motion', 'reduced');
  else document.documentElement.removeAttribute('data-motion');
  if (save) {
    if (legacyConfirmed()) { try { localStorage.setItem(MOTION_KEY, p); } catch { /* storage blocked */ } }
    setAppearancePref('motion', p === 'reduced' ? 'reduced' : 'full');
  }
}

/** True when animation should be avoided now (the user's choice or the system setting). Charts and maps ask this. */
export function motionReduced(): boolean {
  if (currentMotion() === 'reduced') return true;
  if (typeof document !== 'undefined' && document.documentElement.getAttribute('data-motion') === 'reduced') return true;
  return typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}
