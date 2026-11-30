import { savedAppearance } from './appearance';
import { setAppearancePref } from './toggles';

/**
 * The motion preference (item 2): `auto` follows the operating system, `reduced` turns every transition and animation off.
 * UX-13 phase 5: it is the `motion` dimension of the appearance frame (own choice, else the organization default; `reduced` or `full`), not a second
 * browser key. The old key `pmis.motion` is moved to the profile once (LegacySync) and removed.
 */
export type MotionPref = 'auto' | 'reduced';

export function currentMotion(): MotionPref {
  return savedAppearance().motion === 'reduced' ? 'reduced' : 'auto';
}

/** Saves the choice (profile) and sets `data-motion` on the page, which styles/motion.css reads. */
export function applyMotion(p: MotionPref, save = false) {
  if (p === 'reduced') document.documentElement.setAttribute('data-motion', 'reduced');
  else document.documentElement.removeAttribute('data-motion');
  if (save) setAppearancePref('motion', p === 'reduced' ? 'reduced' : 'full');
}

/** True when animation should be avoided now (the user's choice or the system setting). Charts and maps ask this. */
export function motionReduced(): boolean {
  if (currentMotion() === 'reduced') return true;
  return typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}
