import { setToggle, toggleOn } from '@/lib/toggles';

/** N-049: a profile used by assignments asks for a look at the change before it is saved. One switch per browser, on by default (Settings, Screens, Records). */
export const PROFILE_PREVIEW_KEY = 'pmis.profilePreview';
export const profilePreviewOn = (): boolean => toggleOn('profile_preview');
export const setProfilePreview = (on: boolean): void => setToggle('profile_preview', on);
