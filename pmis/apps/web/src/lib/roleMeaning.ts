import { setToggle, toggleOn } from '@/lib/toggles';

/** N-041: the short meaning of each role on the role list. One switch per browser, on by default (Settings, Screens, Records). */
export const ROLE_MEANING_KEY = 'pmis.roleMeaning';
export const roleMeaningOn = (): boolean => toggleOn('role_meaning');
export const setRoleMeaning = (on: boolean): void => setToggle('role_meaning', on);

/** The description in the reading language, else the other one, else empty. */
export const roleMeaning = (r: { description_en?: string | null; description_ar?: string | null }, lang: string): string =>
  ((lang === 'ar' ? r.description_ar || r.description_en : r.description_en || r.description_ar) ?? '').trim();
