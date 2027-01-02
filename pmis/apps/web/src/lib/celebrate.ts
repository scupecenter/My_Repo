import { loadPref, savePref } from '@/lib/localPref';

/** The On-Air celebration (improvement list item 20). One switch per browser, on by default; Settings, Screens, Motion turns it off. */
export const CELEBRATE_KEY = 'workspace.celebrate';
export const celebrateOn = (): boolean => loadPref<boolean>(CELEBRATE_KEY, true) !== false;
export const setCelebrate = (on: boolean): void => savePref(CELEBRATE_KEY, on);

/** True only when a site that was open and not On-Air has just become On-Air: the first read of a site never celebrates. */
export function reachedOnAir(prev: boolean | null, now: boolean): boolean {
  return prev === false && now === true;
}

/** The On-Air board of the regions on the dashboard (N-115). One switch per browser, on by default; Settings, Screens, Motion turns it off. */
export const ONAIR_BOARD_KEY = 'workspace.onair_board';
export const onAirBoardOn = (): boolean => loadPref<boolean>(ONAIR_BOARD_KEY, true) !== false;
export const setOnAirBoard = (on: boolean): void => savePref(ONAIR_BOARD_KEY, on);
