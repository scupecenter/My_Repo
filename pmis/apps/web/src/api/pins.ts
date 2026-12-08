import { useMe } from '@/api/hooks';
import { useUpdateMyProfile } from '@/api/profile';
import { PIN_MAX } from '@/lib/pinKeys';
import { sanitizeUiNav } from '@/lib/sidebarPrefs';

/** The personal pin list of the profile (ui_prefs.sidebar.pins): read it and write the whole list back. One list for menu items, records, views and so on. */
export function usePinList(): { pins: string[]; setPins: (next: string[]) => void; ready: boolean; full: boolean } {
  const me = useMe(true);
  const update = useUpdateMyProfile();
  const side = sanitizeUiNav(me.data?.user.ui_prefs?.sidebar ?? {});
  const pins = side.pins ?? [];
  const setPins = (next: string[]) => {
    const v = me.data?.user.version;
    if (v === undefined) return;
    update.mutate({ version: Number(v), patch: { ui_prefs: { sidebar: { ...side, pins: next.slice(0, PIN_MAX) } } } });
  };
  return { pins, setPins, ready: me.data !== undefined, full: pins.length >= PIN_MAX };
}
