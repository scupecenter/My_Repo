import { loadPref, savePref } from '@/lib/localPref';

/** N-049: a profile used by assignments asks for a look at the change before it is saved. One switch per browser, on by default (Settings, Screens, Records). */
export const PROFILE_PREVIEW_KEY = 'sham.profilePreview';
export const profilePreviewOn = (): boolean => loadPref<boolean>(PROFILE_PREVIEW_KEY, true) !== false;
export const setProfilePreview = (on: boolean): void => savePref(PROFILE_PREVIEW_KEY, on);
