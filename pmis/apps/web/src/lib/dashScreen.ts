/** DB-P16: the dashboard options that live in ui.features, their defaults and the preview of what they do. Pure, so it can be tested. */
import { DASH_COMPARE_ALL_SEED } from '@/api/dashCompareAll';
import { DASH_DEFAULT_FILTER_SEED } from '@/api/dashDefaultFilter';
import { DASH_EMPTY_STATE_SEED } from '@/api/dashEmptyState';
import { DASH_KEYBOARD_SEED } from '@/api/dashKeyboard';
import { DASH_NUMBER_FORMAT_SEED } from '@/api/dashNumberFormat';
import { DASH_PRINT_SEED } from '@/api/dashPrint';

export const DASH_SECTION_SEEDS: Record<string, Record<string, boolean>> = {
  dash_number_format: { ...DASH_NUMBER_FORMAT_SEED },
  dash_empty_state: { ...DASH_EMPTY_STATE_SEED },
  dash_default_filter: { ...DASH_DEFAULT_FILTER_SEED },
  dash_compare_all: { ...DASH_COMPARE_ALL_SEED },
  dash_keyboard: { ...DASH_KEYBOARD_SEED },
  dash_print: { ...DASH_PRINT_SEED },
};

type Sections = Record<string, unknown>;
const section = (s: Sections, k: string): Record<string, boolean> => ({ ...DASH_SECTION_SEEDS[k], ...((s[k] as Record<string, boolean> | undefined) ?? {}) });

/** True when every dashboard option is at its default. */
export const atDefaults = (s: Sections): boolean =>
  Object.keys(DASH_SECTION_SEEDS).every((k) => Object.entries(DASH_SECTION_SEEDS[k]).every(([key, v]) => section(s, k)[key] === v));

/** The sections with every dashboard option put back to its default (other sections stay as they are). */
export const resetSections = (s: Sections): Sections => ({ ...s, ...Object.fromEntries(Object.entries(DASH_SECTION_SEEDS).map(([k, v]) => [k, { ...v }])) });

/** A sample line written with the saved options: a count, a percentage and a missing figure. */
export function previewLine(s: Sections, naWord: string): { count: string; pct: string; na: string } {
  const nf = section(s, 'dash_number_format'), em = section(s, 'dash_empty_state');
  const loc = nf.arabic_digits ? 'ar-LY-u-nu-arab' : 'en-US';
  const f = (n: number, d = 1) => new Intl.NumberFormat(loc, { maximumFractionDigits: d, useGrouping: nf.grouping }).format(n);
  return { count: f(12345.6), pct: `${f(48.2)}%`, na: em.na_label ? naWord : '–' };
}

/** The keys of this browser that belong to the dashboard (sticky filter bar, export format, default filter, remembered period, ...). */
export const dashBrowserKeys = (storage: Storage = localStorage): string[] => {
  const out: string[] = [];
  for (let i = 0; i < storage.length; i++) { const k = storage.key(i); if (k && k.startsWith('dash.')) out.push(k); }
  return out;
};
export const clearDashBrowserKeys = (storage: Storage = localStorage): number => {
  const ks = dashBrowserKeys(storage);
  ks.forEach((k) => storage.removeItem(k));
  return ks.length;
};
