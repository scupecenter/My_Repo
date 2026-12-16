/**
 * Pin keys: the personal pin list (profile ui_prefs.sidebar.pins, at most 20) holds menu keys and, with a prefix, other things a person pins. A key is
 * lowercase letters, digits, "_" and "." (the server check), so ids lose their hyphens. The web ignores a key it does not know.
 *   rec.site.<id>   a site (record)            view.<id>   a saved view           set.<path>   a Settings page           card.<id>   a dashboard card
 */
export const PIN_MAX = 20;
const hex = (id: string) => id.replace(/-/g, '').toLowerCase();
const unhex = (h: string) => (/^[0-9a-f]{32}$/.test(h) ? `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}` : null);

export const recPinKey = (id: string) => `rec.site.${hex(id)}`;
export const viewPinKey = (id: string) => `view.${hex(id)}`;
export const setPinKey = (path: string) => `set.${path.replace(/^\/admin\/settings\/?/, '').replace(/[^a-z0-9]+/gi, '_').toLowerCase().replace(/^_+/, '').replace(/([^_])_+$/, '$1') || 'home'}`.slice(0, 60);
export const cardPinKey = (id: string) => `card.${id.toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+/, '').replace(/([^_])_+$/, '$1')}`.slice(0, 60);

export const parseRecPin = (key: string): string | null => (key.startsWith('rec.site.') ? unhex(key.slice('rec.site.'.length)) : null);
export const parseViewPin = (key: string): string | null => (key.startsWith('view.') ? unhex(key.slice('view.'.length)) : null);
