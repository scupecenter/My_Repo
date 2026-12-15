import { loadPref, savePref } from '@/lib/localPref';

/** N-041: the short meaning of each role on the role list. One switch per browser, on by default (Settings, Screens, Records). */
export const ROLE_MEANING_KEY = 'sham.roleMeaning';
export const roleMeaningOn = (): boolean => loadPref<boolean>(ROLE_MEANING_KEY, true) !== false;
export const setRoleMeaning = (on: boolean): void => savePref(ROLE_MEANING_KEY, on);

/** The description in the reading language, else the other one, else empty. */
export const roleMeaning = (r: { description_en?: string | null; description_ar?: string | null }, lang: string): string =>
  ((lang === 'ar' ? r.description_ar || r.description_en : r.description_en || r.description_ar) ?? '').trim();
