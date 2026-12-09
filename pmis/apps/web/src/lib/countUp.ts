import { loadPref, savePref } from '@/lib/localPref';
import { motionReduced } from '@/lib/motion';

/**
 * Count-up and count-down of numbers (Ahmed 2026-12-01 17:45). One switch per browser, ON by default; Settings, Screens, Motion turns it off. Tests run with it off
 * unless a test saves the choice itself, so a figure is its final value the moment it renders.
 */
export const COUNT_UP_KEY = 'pmis.countup';
export const countUpOn = (): boolean => {
  const saved = loadPref<boolean | null>(COUNT_UP_KEY, null);
  if (saved === null) return import.meta.env.MODE !== 'test';
  return saved !== false;
};
export const setCountUp = (on: boolean): void => savePref(COUNT_UP_KEY, on);
/** True when a figure may tween now: the switch is on and motion is allowed (the app's own choice or the system setting). */
export const countUpAllowed = (): boolean => countUpOn() && !motionReduced();

/** A change caused by the user (a delete, an add, an approval, a filter) opens a short window; a figure that changes inside it steps to the new value, a figure that changes outside it (background polling) jumps. */
let until = 0;
export const markUserAction = (ms = 3000): void => { until = Math.max(until, Date.now() + ms); };
export const userActionActive = (): boolean => Date.now() < until;
/** Elements that already counted up on this page load (a figure counts up once per load). */
export const COUNTED = new Set<string>();
export const resetCounted = (): void => { COUNTED.clear(); until = 0; };

/** Duration of a step: a change of 1 to 3 is quick, a larger one a little longer. */
export const tweenMs = (from: number, to: number, first: boolean): number => (first ? 700 : Math.abs(to - from) <= 3 ? 200 : 350);
export const easeOut = (p: number): number => 1 - Math.pow(1 - p, 3);
