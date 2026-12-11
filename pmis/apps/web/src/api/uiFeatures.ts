import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';
import type { components } from './schema';

/** Contract 0.15.185 (migration 0280): the interface features, a general setting (Administration > Settings > Screens > Interface). */
export type UiFeaturesSetting = components['schemas']['UiFeaturesSetting'];
export type UiFeatures = components['schemas']['UiFeatures'];
export type UiFeaturesPatch = components['schemas']['UiFeaturesPatch'];

/** G3-1 (migration 10010): the grid menus section — the single home for grid keys (decision 13). totals is the org-level totals switch; paste_max_cells
 * is the paste/fill size limit (decision 16: 5,000 cells by default, org-configurable). C3-2 adds fill_pattern (what a drag fill does: 'series'
 * infers a sequence from two anchors, 'copy' repeats the first), clear_number and clear_text (what a cut writes: a cut never fabricates a zero
 * unless the org chose it). The generated OpenAPI type carries grid_menus from this PR, so no intersection is needed. */
export interface GridMenusSetting {
  totals: boolean;
  paste_max_cells: number;
  fill_pattern: 'copy' | 'series';
  clear_number: 'null' | 'zero';
  clear_text: 'empty' | 'null';
}
export const GRID_MENUS_SEED: GridMenusSetting = {
  totals: true,
  paste_max_cells: 5000,
  fill_pattern: 'series',
  clear_number: 'null',
  clear_text: 'empty',
};

/** The look before anything is saved (the seed of the migration), also used while the setting loads. */
export const UI_FEATURES_SEED: UiFeatures = {
  avatars: { style: 'gradient', shape: 'circle', palette: 'varied', in_lists: true },
  new_badge: { enabled: true, days: 14 },
  data_hub: {
    widgets: { quick_bar: true, batches: true, template_changes: true, recent: true, health: true, admin: true }, badge: true,
    default_view: { templates: 'cards', uploads: 'table', exports: 'table', master_import: 'table' }, change_days: 45,
  },
  finance_hub: { widgets: { advances: true, invoices: true, controls: true, quick_links: true, templates: true, outstanding: true }, settle_warn_days: 30, aging_days: [30, 60], match_tolerance_pct: 5, block_payment: false },
  inbox: { tabs_enabled: true, default_tab: 'all', priority_kinds: ['mention', 'approval_due', 'task_returned', 'task_rejected', 'idle_task_alert', 'no_holder', 'absence_alert'] },
  panel: { mode: 'popover', width: 'medium', show_tabs: true },
  row_quick: { hover_actions: false, add_key: false },
  field_registers: { keys: [] },
  dash_number_format: { grouping: true, arabic_digits: false },
  dash_empty_state: { na_label: false, empty_actions: false },
  dash_default_filter: { enabled: false, banner: true },
  dash_compare_all: { all_cards: false, remember: false },
  dash_keyboard: { card_keys: false, still: false },
  dash_print: { filter_header: false, card_csv: false },
  calendar_feed: { dlp_end: false, tool_calibration: false, meeting: false, field_trip: false, vehicle_due: false, pm_due: false },
  derived_dates: { warranty_end: false, equipment_next_due: false, equipment_interval_months: 12, template_tokens: false },
  acceptance: { fail_opens_snag: false, snag_type_id: '', snag_severity: '', snag_scope: 'TE', gate_requires_pass: false, gate_codes: [], pass_rate_in_report: false, pass_rate_amber: 90, pass_rate_red: 75 },
  field_pwa: { enabled: false, cache_hours: 24, max_queue: 50, max_photo_mb: 8, sync_seconds: 60, show_distance: true, distance_unit: 'km' },
  map: { enabled: false, tile_url: '', min_zoom: 0, max_zoom: 18, attribution: '', center_lat: 32.9, center_lon: 13.2, default_zoom: 6, weather_mode: 'off', weather_note_en: '', weather_note_ar: '', route_link_url: '' },
  unsaved_guard: { enabled: true, settings: true, dialogs: true, drawers: true, inline: true, composers: true, navigation: true, pages: true },
  my_day: { enabled: true, change_days: 3 },
  field_first: { tab_bar: false, pull_refresh: false, one_hand: false },
  // 0.15.849 (B-025): refresh intervals, the recent-records count and the timeline colour row (were constants in the code).
  polling: { menu_seconds: 60, presence_seconds: 30, data_hub_seconds: 60 },
  records: { recent_max: 6 },
  charts: { tones: ['#0f766e', '#b45309', '#1d4ed8', '#9333ea', '#be123c', '#4d7c0f', '#0e7490', '#a16207'] },
  contractor_watch: { enabled: true, include_expiring: true, include_missing: true, min_score: 60, min_late_tasks: 3, show_ok: false },
  cpm: { enabled: true, show_float: true, near_days: 5, deadline: 'baseline', deadline_offset_days: 0, min_duration_days: 0 },
  triage: { keys: true, later: 'tomorrow', group: 'none', bulk_confirm: 20 },
  grid_menus: GRID_MENUS_SEED,
};

export const useUiFeaturesSetting = (enabled = true) =>
  useQuery({ queryKey: ['ui-features'], enabled, staleTime: 300_000, retry: false, queryFn: () => api.get<UiFeaturesSetting>('/settings/ui-features') });

/** 0.15.849 (B-025): the polling intervals in ms (the setting ui.features, section polling; the seed until the setting loads). */
export function usePollMs(): { menu: number; presence: number; dataHub: number } {
  const p = useUiFeatures().polling;
  return { menu: (p?.menu_seconds ?? 60) * 1000, presence: (p?.presence_seconds ?? 30) * 1000, dataHub: (p?.data_hub_seconds ?? 60) * 1000 };
}

/** Every section, each one complete; the seed fills what the server did not send. */
export function useUiFeatures(): UiFeatures {
  const q = useUiFeaturesSetting();
  return { ...UI_FEATURES_SEED, ...q.data?.sections };
}

/** G3-1: the grid menus section (seed while the setting loads). */
export function useGridMenus(): GridMenusSetting {
  const f = useUiFeatures();
  return { ...GRID_MENUS_SEED, ...f.grid_menus };
}

/** PUT /settings/ui-features: a System Admin or an all-regions delegate of admin.settings, a reason and If-Match. */
export function useSaveUiFeatures() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { sections: UiFeaturesPatch; reason: string; version: number }) =>
      api.put<UiFeaturesSetting>('/settings/ui-features', { version: v.version, body: { sections: v.sections, reason: v.reason } }),
    onSuccess: (r) => qc.setQueryData(['ui-features'], r),
  });
}
