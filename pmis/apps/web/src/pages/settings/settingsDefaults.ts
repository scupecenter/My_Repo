import type { UiFeatures } from '@/api/uiFeatures';
import { UI_FEATURES_SEED } from '@/api/uiFeatures';

/**
 * Which sections of Settings hold a value that differs from what the system ships with. Derived only from defaults the system already has (the seed
 * of the interface features); sections whose default lives on the server only are not listed here and show no dot.
 */
const KEYS: Record<string, readonly (keyof UiFeatures)[]> = {
  'screens/dashboard': ['dash_number_format', 'dash_empty_state', 'dash_default_filter'],
  'screens/field-mode': ['field_pwa'],
  'screens/map': ['map'],
  'screens/data-hub': ['data_hub'],
  'screens/finance-hub': ['finance_hub'],
  'screens/interface': ['avatars', 'new_badge', 'inbox', 'panel', 'unsaved_guard', 'my_day', 'polling', 'records', 'charts'],
};
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function changedSections(f: UiFeatures): Set<string> {
  const out = new Set<string>();
  for (const [id, keys] of Object.entries(KEYS)) if (keys.some((k) => f[k] !== undefined && !same(f[k], UI_FEATURES_SEED[k]))) out.add(id);
  return out;
}
export const tabHasChanged = (changed: Set<string>, tab: string): boolean => [...changed].some((id) => id.startsWith(`${tab}/`));
