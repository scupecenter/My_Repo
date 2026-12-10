import { flushSync } from 'react-dom';
import { motionReduced } from './motion';

type VT = { startViewTransition?: (cb: () => void) => unknown };

/** MO-3: run a navigation inside a View Transition, so the list cross-fades into the record. No support, reduced motion or motion level off or reduced means the plain navigation runs, never a delay. */
export function canViewTransition(): boolean {
  if (typeof document === 'undefined' || typeof (document as unknown as VT).startViewTransition !== 'function') return false;
  if (motionReduced()) return false;
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return false;
  // the profile's motion level (off, reduced) sets data-motion=reduced on the page
  return document.documentElement.getAttribute('data-motion') !== 'reduced';
}

export function withViewTransition(go: () => void): void {
  if (!canViewTransition()) { go(); return; }
  (document as unknown as Required<VT>).startViewTransition(() => { flushSync(go); });
}
