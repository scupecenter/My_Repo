import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { delegate, startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';
import { putUiFeatures } from './ui-features-write';

/**
 * Migrations 0280 and 0281, contracts 0.15.185 and 0.15.250: the interface features are one guarded setting (ui.features), read by every signed-in user, written by a System Admin
 * or an all-regions delegate of admin.settings with a reason and If-Match, closed per section, audited.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let plain: Actor;
let delegateAll: Actor;
let delegateReg: Actor;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  plain = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [4], modules: null });
  delegateAll = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [4], modules: null });
  await delegate(db, delegateAll.user.id, [['admin.settings', 'edit']]);
  delegateReg = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [4], modules: null });
  await delegate(db, delegateReg.user.id, [['admin.settings', 'edit']], [4]);
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const etag = (res: { headers: Record<string, unknown> }): string => String(res.headers.etag);
const codes = (res: { body: any }): string[] => (res.body.errors ?? []).map((e: { path: string; code: string }) => `${e.path}:${e.code}`).sort();
const put = (who: Actor, body: unknown, tag?: string) => who.api.call('put', '/settings/ui-features', body, tag === undefined ? {} : { 'If-Match': tag });
const AV = { style: 'geometric', shape: 'rounded', palette: 'brand', in_lists: false };
const NB = { enabled: false, days: 30 };
const INBOX_SEED = { tabs_enabled: true, default_tab: 'all', priority_kinds: ['mention', 'approval_due', 'task_returned', 'task_rejected', 'idle_task_alert', 'no_holder', 'absence_alert'] };
const DASH_NUMBER_FORMAT_SEED = { grouping: true, arabic_digits: false };
const DASH_EMPTY_STATE_SEED = { na_label: false, empty_actions: false };
const DASH_DEFAULT_FILTER_SEED = { enabled: false, banner: true };
const DASH_COMPARE_ALL_SEED = { all_cards: false, remember: false };
const DASH_KEYBOARD_SEED = { card_keys: false, still: false };
const DASH_PRINT_SEED = { filter_header: false, card_csv: false };
const CALENDAR_FEED_SEED = { dlp_end: false, tool_calibration: false, meeting: false, field_trip: false, vehicle_due: false, pm_due: false };
const DERIVED_SEED = { warranty_end: false, equipment_next_due: false, equipment_interval_months: 12, template_tokens: false };
const ACCEPTANCE_SEED = { fail_opens_snag: false, snag_type_id: '', snag_severity: '', snag_scope: 'TE', gate_requires_pass: false, gate_codes: [], pass_rate_in_report: false, pass_rate_amber: 90, pass_rate_red: 75 };
const ROW_QUICK_SEED = { hover_actions: false, add_key: false };
const FIELD_SEED = { enabled: false, cache_hours: 24, max_queue: 50, max_photo_mb: 8, sync_seconds: 60, show_distance: true, distance_unit: 'km' };
const HUB_SEED = { widgets: { quick_bar: true, batches: true, template_changes: true, recent: true, health: true, admin: true }, badge: true, default_view: { templates: 'cards', uploads: 'table', exports: 'table', master_import: 'table' }, change_days: 45 };
const MAP_SEED = { enabled: false, tile_url: '', min_zoom: 0, max_zoom: 18, attribution: '', center_lat: 32.9, center_lon: 13.2, default_zoom: 6, weather_mode: 'off', weather_note_en: '', weather_note_ar: '', route_link_url: '' };
const FIN_SEED = { widgets: { advances: true, invoices: true, quick_links: true, templates: true, controls: true, outstanding: true }, settle_warn_days: 30, aging_days: [30, 60], block_payment: false, match_tolerance_pct: 5 };
const FREG_SEED = { keys: [] as string[] };
const GUARD_SEED = { enabled: true, settings: true, dialogs: true, drawers: true, inline: true, composers: true, navigation: true, pages: true };
const POLL_SEED = { menu_seconds: 60, presence_seconds: 30, data_hub_seconds: 60 };
const RECORDS_SEED = { recent_max: 6 };
const CHARTS_SEED = { tones: ['#0f766e', '#b45309', '#1d4ed8', '#9333ea', '#be123c', '#4d7c0f', '#0e7490', '#a16207'] };
const PANEL_SEED = { mode: 'popover', width: 'medium', show_tabs: true };
const MYDAY_SEED = { enabled: true, change_days: 3 };
const CPM_SEED = { enabled: true, show_float: true, near_days: 5, deadline: 'baseline', deadline_offset_days: 0, min_duration_days: 0 };
const TRIAGE_SEED = { keys: true, later: 'tomorrow', group: 'none', bulk_confirm: 20 };
const CONTRACTOR_WATCH_SEED = { enabled: true, include_expiring: true, include_missing: true, min_score: 60, min_late_tasks: 3, show_ok: false };
const TIME_SEED = { enabled: false, allow_timer: false, billable_flag: false, require_note: false, max_hours_per_day: 12, week_start: 'sat', lock_days: 7 };
const FIRST_SEED = { tab_bar: false, pull_refresh: false, one_hand: false };
const LOADING_SEED = { enabled: true, level: 'full' };
const INBOX = { tabs_enabled: true, default_tab: 'priority', priority_kinds: ['mention', 'system'] };

describe('Settings > Screens > Interface (ui.features)', () => {
  it('every signed-in user reads the seed before any save, with an ETag', async () => {
    const res = await plain.api.call('get', '/settings/ui-features');
    expect(res.status).toBe(200);
    expect(res.body.sections).toEqual({
      avatars: { style: 'gradient', shape: 'circle', palette: 'varied', in_lists: true },
      new_badge: { enabled: true, days: 14 },
      inbox: INBOX_SEED,
      data_hub: HUB_SEED, row_quick: ROW_QUICK_SEED, dash_number_format: DASH_NUMBER_FORMAT_SEED, dash_empty_state: DASH_EMPTY_STATE_SEED, dash_default_filter: DASH_DEFAULT_FILTER_SEED, dash_compare_all: DASH_COMPARE_ALL_SEED, dash_keyboard: DASH_KEYBOARD_SEED, dash_print: DASH_PRINT_SEED, calendar_feed: CALENDAR_FEED_SEED, derived_dates: DERIVED_SEED, field_pwa: FIELD_SEED, map: MAP_SEED, my_day: MYDAY_SEED, time_tracking: TIME_SEED, field_first: FIRST_SEED, loading: LOADING_SEED, field_registers: FREG_SEED, acceptance: ACCEPTANCE_SEED, triage: TRIAGE_SEED, cpm: CPM_SEED,
||||||| 2b6c4c2659
      data_hub: HUB_SEED, row_quick: ROW_QUICK_SEED, dash_number_format: DASH_NUMBER_FORMAT_SEED, dash_empty_state: DASH_EMPTY_STATE_SEED, dash_default_filter: DASH_DEFAULT_FILTER_SEED, dash_compare_all: DASH_COMPARE_ALL_SEED, field_registers: FREG_SEED, dash_keyboard: DASH_KEYBOARD_SEED, dash_print: DASH_PRINT_SEED, calendar_feed: CALENDAR_FEED_SEED, acceptance: ACCEPTANCE_SEED, derived_dates: DERIVED_SEED, field_pwa: FIELD_SEED, map: MAP_SEED, my_day: MYDAY_SEED, time_tracking: TIME_SEED, field_first: FIRST_SEED, triage: TRIAGE_SEED, cpm: CPM_SEED,
      data_hub: HUB_SEED, row_quick: ROW_QUICK_SEED, dash_number_format: DASH_NUMBER_FORMAT_SEED, dash_empty_state: DASH_EMPTY_STATE_SEED, dash_default_filter: DASH_DEFAULT_FILTER_SEED, dash_compare_all: DASH_COMPARE_ALL_SEED, field_registers: FREG_SEED, dash_keyboard: DASH_KEYBOARD_SEED, dash_print: DASH_PRINT_SEED, calendar_feed: CALENDAR_FEED_SEED, acceptance: ACCEPTANCE_SEED, derived_dates: DERIVED_SEED, field_pwa: FIELD_SEED, map: MAP_SEED, my_day: MYDAY_SEED, time_tracking: TIME_SEED, field_first: FIRST_SEED, triage: TRIAGE_SEED, contractor_watch: CONTRACTOR_WATCH_SEED, cpm: CPM_SEED,
      panel: PANEL_SEED,
      unsaved_guard: GUARD_SEED,
      finance_hub: FIN_SEED,
      polling: POLL_SEED, records: RECORDS_SEED, charts: CHARTS_SEED,
    });
    expect(etag(res)).toBe(`"${res.body.version}"`);
  });

  it('refuses a plain user and a one-region delegate; needs a reason; closed body with field errors; If-Match', async () => {
    expect((await putUiFeatures(plain, { sections: { avatars: AV }, reason: 'Try it' })).status).toBe(403);
    expect((await putUiFeatures(delegateReg, { sections: { avatars: AV }, reason: 'Try it' })).status).toBe(403);
    expect((await putUiFeatures(admin, { sections: { avatars: AV } })).status).toBe(422);
    const bad = await putUiFeatures(admin, {
      sections: { avatars: { style: 'cartoon', shape: 'square', palette: 'x', in_lists: 'yes', size: 1 }, new_badge: { enabled: true, days: 400 }, not_a_section: {} },
      extra: 1, reason: 'Bad values',
    });
    expect(bad.status).toBe(422);
    expect(codes(bad)).toEqual([
      '/extra:unknown_key', '/sections/avatars/in_lists:invalid', '/sections/avatars/palette:invalid', '/sections/avatars/shape:invalid',
      '/sections/avatars/size:unknown_key', '/sections/avatars/style:invalid', '/sections/new_badge/days:out_of_range', '/sections/not_a_section:unknown_key',
    ]);
    const zero = await putUiFeatures(admin, { sections: { new_badge: { enabled: true, days: 0 } }, reason: 'Zero days' });
    expect(codes(zero)).toEqual(['/sections/new_badge/days:out_of_range']);
    const frac = await putUiFeatures(admin, { sections: { new_badge: { enabled: true, days: 1.5 } }, reason: 'Fraction' });
    expect(codes(frac)).toEqual(['/sections/new_badge/days:invalid']);
    const missing = await putUiFeatures(admin, { sections: { avatars: { style: 'none' } }, reason: 'Incomplete section' });
    expect(codes(missing)).toEqual(['/sections/avatars/in_lists:invalid', '/sections/avatars/palette:invalid', '/sections/avatars/shape:invalid']);
  });

  it('an all-regions delegate saves one section, the other keeps its value, a stale ETag is refused, and the change is audited with before and after', async () => {
    const cur = await admin.api.call('get', '/settings/ui-features');
    const res = await putUiFeatures(delegateAll, { sections: { avatars: AV }, reason: 'Square avatars in the lists' });
    expect(res.status).toBe(200);
    expect(res.body.sections.avatars).toEqual(AV);
    expect(res.body.sections.new_badge).toEqual(cur.body.sections.new_badge);
    expect(res.body.updated_by).toMatchObject({ id: delegateAll.user.id });
    expect(etag(res)).not.toBe(etag(cur));
    expect((await put(admin, { sections: { new_badge: NB }, reason: 'Stale' }, etag(cur))).status).toBe(412);
    const both = await putUiFeatures(admin, { sections: { avatars: AV, new_badge: NB }, reason: 'Both sections' });
    expect(both.status).toBe(200);
    expect(both.body.sections).toEqual({ avatars: AV, new_badge: NB, inbox: INBOX_SEED, panel: PANEL_SEED, data_hub: HUB_SEED, row_quick: ROW_QUICK_SEED, dash_number_format: DASH_NUMBER_FORMAT_SEED, dash_empty_state: DASH_EMPTY_STATE_SEED, dash_default_filter: DASH_DEFAULT_FILTER_SEED, dash_compare_all: DASH_COMPARE_ALL_SEED, dash_keyboard: DASH_KEYBOARD_SEED, dash_print: DASH_PRINT_SEED, calendar_feed: CALENDAR_FEED_SEED, derived_dates: DERIVED_SEED, field_pwa: FIELD_SEED, map: MAP_SEED, my_day: MYDAY_SEED, field_first: FIRST_SEED, loading: LOADING_SEED, time_tracking: TIME_SEED, unsaved_guard: GUARD_SEED, finance_hub: FIN_SEED, polling: POLL_SEED, records: RECORDS_SEED, charts: CHARTS_SEED, both.body.sections).toEqual({ avatars: AV, new_badge: NB, inbox: INBOX_SEED, panel: PANEL_SEED, data_hub: HUB_SEED, row_quick: ROW_QUICK_SEED, dash_number_format: DASH_NUMBER_FORMAT_SEED, dash_empty_state: DASH_EMPTY_STATE_SEED, dash_default_filter: DASH_DEFAULT_FILTER_SEED, dash_compare_all: DASH_COMPARE_ALL_SEED, field_registers: FREG_SEED, dash_keyboard: DASH_KEYBOARD_SEED, dash_print: DASH_PRINT_SEED, calendar_feed: CALENDAR_FEED_SEED, acceptance: ACCEPTANCE_SEED, derived_dates: DERIVED_SEED, field_pwa: FIELD_SEED, map: MAP_SEED, my_day: MYDAY_SEED, field_first: FIRST_SEED, triage: TRIAGE_SEED, cpm: CPM_SEED, time_tracking: TIME_SEED, unsaved_guard: GUARD_SEED, finance_hub: FIN_SEED, polling: POLL_SEED, records: RECORDS_SEED, charts: CHARTS_SEED });
||||||| 2b6c4c2659
    expect(both.body.sections).toEqual({ avatars: AV, new_badge: NB, inbox: INBOX_SEED, panel: PANEL_SEED, data_hub: HUB_SEED, row_quick: ROW_QUICK_SEED, dash_number_format: DASH_NUMBER_FORMAT_SEED, dash_empty_state: DASH_EMPTY_STATE_SEED, dash_default_filter: DASH_DEFAULT_FILTER_SEED, dash_compare_all: DASH_COMPARE_ALL_SEED, field_registers: FREG_SEED, dash_keyboard: DASH_KEYBOARD_SEED, dash_print: DASH_PRINT_SEED, calendar_feed: CALENDAR_FEED_SEED, acceptance: ACCEPTANCE_SEED, derived_dates: DERIVED_SEED, field_pwa: FIELD_SEED, map: MAP_SEED, my_day: MYDAY_SEED, field_first: FIRST_SEED, triage: TRIAGE_SEED, cpm: CPM_SEED, time_tracking: TIME_SEED, unsaved_guard: GUARD_SEED, finance_hub: FIN_SEED, polling: POLL_SEED, records: RECORDS_SEED, charts: CHARTS_SEED });
    expect(both.body.sections).toEqual({ avatars: AV, new_badge: NB, inbox: INBOX_SEED, panel: PANEL_SEED, data_hub: HUB_SEED, row_quick: ROW_QUICK_SEED, dash_number_format: DASH_NUMBER_FORMAT_SEED, dash_empty_state: DASH_EMPTY_STATE_SEED, dash_default_filter: DASH_DEFAULT_FILTER_SEED, dash_compare_all: DASH_COMPARE_ALL_SEED, field_registers: FREG_SEED, dash_keyboard: DASH_KEYBOARD_SEED, dash_print: DASH_PRINT_SEED, calendar_feed: CALENDAR_FEED_SEED, acceptance: ACCEPTANCE_SEED, derived_dates: DERIVED_SEED, field_pwa: FIELD_SEED, map: MAP_SEED, my_day: MYDAY_SEED, field_first: FIRST_SEED, triage: TRIAGE_SEED, contractor_watch: CONTRACTOR_WATCH_SEED, cpm: CPM_SEED, time_tracking: TIME_SEED, unsaved_guard: GUARD_SEED, finance_hub: FIN_SEED, polling: POLL_SEED, records: RECORDS_SEED, charts: CHARTS_SEED });
    const rows = await db.query("SELECT entity_id, before, after, reason FROM audit_log WHERE action = 'ui_features_update' ORDER BY id DESC LIMIT 1");
    expect(rows.rows[0]).toMatchObject({ entity_id: 'ui.features', reason: 'Both sections', after: { avatars: AV, new_badge: NB, inbox: INBOX_SEED, panel: PANEL_SEED, data_hub: HUB_SEED, row_quick: ROW_QUICK_SEED, dash_number_format: DASH_NUMBER_FORMAT_SEED, dash_empty_state: DASH_EMPTY_STATE_SEED, dash_default_filter: DASH_DEFAULT_FILTER_SEED, dash_compare_all: DASH_COMPARE_ALL_SEED, dash_keyboard: DASH_KEYBOARD_SEED, dash_print: DASH_PRINT_SEED, calendar_feed: CALENDAR_FEED_SEED, derived_dates: DERIVED_SEED, field_pwa: FIELD_SEED, map: MAP_SEED, my_day: MYDAY_SEED, field_first: FIRST_SEED, loading: LOADING_SEED, time_tracking: TIME_SEED, unsaved_guard: GUARD_SEED, finance_hub: FIN_SEED, polling: POLL_SEED, records: RECORDS_SEED, charts: CHARTS_SEED, rows.rows[0]).toMatchObject({ entity_id: 'ui.features', reason: 'Both sections', after: { avatars: AV, new_badge: NB, inbox: INBOX_SEED, panel: PANEL_SEED, data_hub: HUB_SEED, row_quick: ROW_QUICK_SEED, dash_number_format: DASH_NUMBER_FORMAT_SEED, dash_empty_state: DASH_EMPTY_STATE_SEED, dash_default_filter: DASH_DEFAULT_FILTER_SEED, dash_compare_all: DASH_COMPARE_ALL_SEED, field_registers: FREG_SEED, dash_keyboard: DASH_KEYBOARD_SEED, dash_print: DASH_PRINT_SEED, calendar_feed: CALENDAR_FEED_SEED, acceptance: ACCEPTANCE_SEED, derived_dates: DERIVED_SEED, field_pwa: FIELD_SEED, map: MAP_SEED, my_day: MYDAY_SEED, field_first: FIRST_SEED, triage: TRIAGE_SEED, cpm: CPM_SEED, time_tracking: TIME_SEED, unsaved_guard: GUARD_SEED, finance_hub: FIN_SEED, polling: POLL_SEED, records: RECORDS_SEED, charts: CHARTS_SEED } });
||||||| 2b6c4c2659
    expect(rows.rows[0]).toMatchObject({ entity_id: 'ui.features', reason: 'Both sections', after: { avatars: AV, new_badge: NB, inbox: INBOX_SEED, panel: PANEL_SEED, data_hub: HUB_SEED, row_quick: ROW_QUICK_SEED, dash_number_format: DASH_NUMBER_FORMAT_SEED, dash_empty_state: DASH_EMPTY_STATE_SEED, dash_default_filter: DASH_DEFAULT_FILTER_SEED, dash_compare_all: DASH_COMPARE_ALL_SEED, field_registers: FREG_SEED, dash_keyboard: DASH_KEYBOARD_SEED, dash_print: DASH_PRINT_SEED, calendar_feed: CALENDAR_FEED_SEED, acceptance: ACCEPTANCE_SEED, derived_dates: DERIVED_SEED, field_pwa: FIELD_SEED, map: MAP_SEED, my_day: MYDAY_SEED, field_first: FIRST_SEED, triage: TRIAGE_SEED, cpm: CPM_SEED, time_tracking: TIME_SEED, unsaved_guard: GUARD_SEED, finance_hub: FIN_SEED, polling: POLL_SEED, records: RECORDS_SEED, charts: CHARTS_SEED } });
    expect(rows.rows[0]).toMatchObject({ entity_id: 'ui.features', reason: 'Both sections', after: { avatars: AV, new_badge: NB, inbox: INBOX_SEED, panel: PANEL_SEED, data_hub: HUB_SEED, row_quick: ROW_QUICK_SEED, dash_number_format: DASH_NUMBER_FORMAT_SEED, dash_empty_state: DASH_EMPTY_STATE_SEED, dash_default_filter: DASH_DEFAULT_FILTER_SEED, dash_compare_all: DASH_COMPARE_ALL_SEED, field_registers: FREG_SEED, dash_keyboard: DASH_KEYBOARD_SEED, dash_print: DASH_PRINT_SEED, calendar_feed: CALENDAR_FEED_SEED, acceptance: ACCEPTANCE_SEED, derived_dates: DERIVED_SEED, field_pwa: FIELD_SEED, map: MAP_SEED, my_day: MYDAY_SEED, field_first: FIRST_SEED, triage: TRIAGE_SEED, contractor_watch: CONTRACTOR_WATCH_SEED, cpm: CPM_SEED, time_tracking: TIME_SEED, unsaved_guard: GUARD_SEED, finance_hub: FIN_SEED, polling: POLL_SEED, records: RECORDS_SEED, charts: CHARTS_SEED } });
    expect(rows.rows[0].before.avatars).toEqual(AV);
    expect((await plain.api.call('get', '/settings/ui-features')).body.sections).toEqual({ avatars: AV, new_badge: NB, inbox: INBOX_SEED, panel: PANEL_SEED, data_hub: HUB_SEED, row_quick: ROW_QUICK_SEED, dash_number_format: DASH_NUMBER_FORMAT_SEED, dash_empty_state: DASH_EMPTY_STATE_SEED, dash_default_filter: DASH_DEFAULT_FILTER_SEED, dash_compare_all: DASH_COMPARE_ALL_SEED, dash_keyboard: DASH_KEYBOARD_SEED, dash_print: DASH_PRINT_SEED, calendar_feed: CALENDAR_FEED_SEED, derived_dates: DERIVED_SEED, field_pwa: FIELD_SEED, map: MAP_SEED, my_day: MYDAY_SEED, field_first: FIRST_SEED, loading: LOADING_SEED, time_tracking: TIME_SEED, unsaved_guard: GUARD_SEED, finance_hub: FIN_SEED, polling: POLL_SEED, records: RECORDS_SEED, charts: CHARTS_SEED, (await plain.api.call('get', '/settings/ui-features')).body.sections).toEqual({ avatars: AV, new_badge: NB, inbox: INBOX_SEED, panel: PANEL_SEED, data_hub: HUB_SEED, row_quick: ROW_QUICK_SEED, dash_number_format: DASH_NUMBER_FORMAT_SEED, dash_empty_state: DASH_EMPTY_STATE_SEED, dash_default_filter: DASH_DEFAULT_FILTER_SEED, dash_compare_all: DASH_COMPARE_ALL_SEED, field_registers: FREG_SEED, dash_keyboard: DASH_KEYBOARD_SEED, dash_print: DASH_PRINT_SEED, calendar_feed: CALENDAR_FEED_SEED, acceptance: ACCEPTANCE_SEED, derived_dates: DERIVED_SEED, field_pwa: FIELD_SEED, map: MAP_SEED, my_day: MYDAY_SEED, field_first: FIRST_SEED, triage: TRIAGE_SEED, cpm: CPM_SEED, time_tracking: TIME_SEED, unsaved_guard: GUARD_SEED, finance_hub: FIN_SEED, polling: POLL_SEED, records: RECORDS_SEED, charts: CHARTS_SEED });
||||||| 2b6c4c2659
    expect((await plain.api.call('get', '/settings/ui-features')).body.sections).toEqual({ avatars: AV, new_badge: NB, inbox: INBOX_SEED, panel: PANEL_SEED, data_hub: HUB_SEED, row_quick: ROW_QUICK_SEED, dash_number_format: DASH_NUMBER_FORMAT_SEED, dash_empty_state: DASH_EMPTY_STATE_SEED, dash_default_filter: DASH_DEFAULT_FILTER_SEED, dash_compare_all: DASH_COMPARE_ALL_SEED, field_registers: FREG_SEED, dash_keyboard: DASH_KEYBOARD_SEED, dash_print: DASH_PRINT_SEED, calendar_feed: CALENDAR_FEED_SEED, acceptance: ACCEPTANCE_SEED, derived_dates: DERIVED_SEED, field_pwa: FIELD_SEED, map: MAP_SEED, my_day: MYDAY_SEED, field_first: FIRST_SEED, triage: TRIAGE_SEED, cpm: CPM_SEED, time_tracking: TIME_SEED, unsaved_guard: GUARD_SEED, finance_hub: FIN_SEED, polling: POLL_SEED, records: RECORDS_SEED, charts: CHARTS_SEED });
    expect((await plain.api.call('get', '/settings/ui-features')).body.sections).toEqual({ avatars: AV, new_badge: NB, inbox: INBOX_SEED, panel: PANEL_SEED, data_hub: HUB_SEED, row_quick: ROW_QUICK_SEED, dash_number_format: DASH_NUMBER_FORMAT_SEED, dash_empty_state: DASH_EMPTY_STATE_SEED, dash_default_filter: DASH_DEFAULT_FILTER_SEED, dash_compare_all: DASH_COMPARE_ALL_SEED, field_registers: FREG_SEED, dash_keyboard: DASH_KEYBOARD_SEED, dash_print: DASH_PRINT_SEED, calendar_feed: CALENDAR_FEED_SEED, acceptance: ACCEPTANCE_SEED, derived_dates: DERIVED_SEED, field_pwa: FIELD_SEED, map: MAP_SEED, my_day: MYDAY_SEED, field_first: FIRST_SEED, triage: TRIAGE_SEED, contractor_watch: CONTRACTOR_WATCH_SEED, cpm: CPM_SEED, time_tracking: TIME_SEED, unsaved_guard: GUARD_SEED, finance_hub: FIN_SEED, polling: POLL_SEED, records: RECORDS_SEED, charts: CHARTS_SEED });
    const back = await putUiFeatures(admin, {
      sections: { avatars: { style: 'gradient', shape: 'circle', palette: 'varied', in_lists: true }, new_badge: { enabled: true, days: 14 } }, reason: 'Back to the default',
    });
    expect(back.status).toBe(200);
  });

  it('the inbox section (0281): saved on its own, closed, kinds checked, and the other sections keep their value', async () => {
    const cur = await admin.api.call('get', '/settings/ui-features');
    const bad = await putUiFeatures(admin, { sections: { inbox: { tabs_enabled: 'yes', default_tab: 'inbox', priority_kinds: ['mention', 'nope'], extra: 1 } }, reason: 'Bad inbox' });
    expect(bad.status).toBe(422);
    expect(codes(bad)).toEqual(['/sections/inbox/default_tab:invalid', '/sections/inbox/extra:unknown_key', '/sections/inbox/priority_kinds:invalid', '/sections/inbox/tabs_enabled:invalid']);
    const notList = await putUiFeatures(admin, { sections: { inbox: { ...INBOX, priority_kinds: 'mention' } }, reason: 'Not a list' });
    expect(codes(notList)).toEqual(['/sections/inbox/priority_kinds:invalid']);
    const ok = await putUiFeatures(admin, { sections: { inbox: INBOX }, reason: 'Priority tab first' });
    expect(ok.status).toBe(200);
    expect(ok.body.sections.inbox).toEqual(INBOX);
    expect(ok.body.sections.avatars).toEqual(cur.body.sections.avatars);
    expect((await plain.api.call('get', '/settings/ui-features')).body.sections.inbox).toEqual(INBOX);




    const back = await putUiFeatures(admin, { sections: { inbox: INBOX_SEED, panel: PANEL_SEED, data_hub: HUB_SEED, row_quick: ROW_QUICK_SEED, dash_number_format: DASH_NUMBER_FORMAT_SEED, dash_empty_state: DASH_EMPTY_STATE_SEED, dash_default_filter: DASH_DEFAULT_FILTER_SEED, dash_compare_all: DASH_COMPARE_ALL_SEED, field_registers: FREG_SEED, dash_keyboard: DASH_KEYBOARD_SEED, dash_print: DASH_PRINT_SEED, calendar_feed: CALENDAR_FEED_SEED, acceptance: ACCEPTANCE_SEED, derived_dates: DERIVED_SEED, field_pwa: FIELD_SEED, map: MAP_SEED, unsaved_guard: GUARD_SEED, finance_hub: FIN_SEED, polling: POLL_SEED, records: RECORDS_SEED, charts: CHARTS_SEED }, reason: 'Back to the default' });
    expect(back.status).toBe(200);
  });

  it('the panel section (0282): saved on its own, closed, values checked, and the other sections keep their value', async () => {
    const cur = await admin.api.call('get', '/settings/ui-features');
    const bad = await putUiFeatures(admin, { sections: { panel: { mode: 'drawer', width: 'huge', show_tabs: 'yes', extra: 1 } }, reason: 'Bad panel' });
    expect(bad.status).toBe(422);
    expect(codes(bad)).toEqual(['/sections/panel/extra:unknown_key', '/sections/panel/mode:invalid', '/sections/panel/show_tabs:invalid', '/sections/panel/width:invalid']);
    const PANEL = { mode: 'side_panel', width: 'wide', show_tabs: false };
    const ok = await putUiFeatures(admin, { sections: { panel: PANEL }, reason: 'Side panel' });
    expect(ok.status).toBe(200);
    expect(ok.body.sections.panel).toEqual(PANEL);
    expect(ok.body.sections.inbox).toEqual(cur.body.sections.inbox);
    expect((await plain.api.call('get', '/settings/ui-features')).body.sections.panel).toEqual(PANEL);
    const back = await putUiFeatures(admin, { sections: { panel: PANEL_SEED }, reason: 'Back to the default' });
    expect(back.status).toBe(200);
  });

  it('the unsaved_guard section (0401): saved on its own, every key a boolean and required, closed, other sections keep their value', async () => {
    const cur = await admin.api.call('get', '/settings/ui-features');
    const bad = await putUiFeatures(admin, { sections: { unsaved_guard: { enabled: 'yes', settings: true, extra: 1 } }, reason: 'Bad guard' });
    expect(bad.status).toBe(422);
    expect(codes(bad)).toEqual(expect.arrayContaining(['/sections/unsaved_guard/enabled:invalid', '/sections/unsaved_guard/extra:unknown_key', '/sections/unsaved_guard/dialogs:required']));
    const OFF = { ...GUARD_SEED, composers: false, navigation: false };
    const ok = await putUiFeatures(admin, { sections: { unsaved_guard: OFF }, reason: 'Guard off for composers' });
    expect(ok.status).toBe(200);
    expect(ok.body.sections.unsaved_guard).toEqual(OFF);
    expect(ok.body.sections.panel).toEqual(cur.body.sections.panel);
    expect((await plain.api.call('get', '/settings/ui-features')).body.sections.unsaved_guard).toEqual(OFF);
    const back = await putUiFeatures(admin, { sections: { unsaved_guard: GUARD_SEED }, reason: 'Back to the default' });
    expect(back.status).toBe(200);
  });

  it('the polling, records, charts and data_hub.change_days settings (0849): ranges checked, closed, saved on their own, other sections keep their value', async () => {
    const cur = await admin.api.call('get', '/settings/ui-features');
    const bad = await putUiFeatures(admin, { sections: { polling: { menu_seconds: 2, presence_seconds: 'x', extra: 1 }, records: { recent_max: 99 }, charts: { tones: ['#fff', 'red', '#000000', '#111111'] }, data_hub: { ...HUB_SEED, change_days: 3 } }, reason: 'Bad values' });
    expect(bad.status).toBe(422);
    expect(codes(bad)).toEqual(expect.arrayContaining(['/sections/polling/menu_seconds:out_of_range', '/sections/polling/presence_seconds:invalid', '/sections/polling/extra:unknown_key', '/sections/records/recent_max:out_of_range', '/sections/charts/tones:invalid', '/sections/data_hub/change_days:out_of_range']));
    const POLL = { menu_seconds: 90, presence_seconds: 45, data_hub_seconds: 120 };
    const TONES = ['#111111', '#222222', '#333333', '#444444'];
    const ok = await putUiFeatures(admin, { sections: { polling: POLL, records: { recent_max: 10 }, charts: { tones: TONES }, data_hub: { ...HUB_SEED, change_days: 30 } }, reason: 'Tune the refresh' });
    expect(ok.status).toBe(200);
    expect(ok.body.sections).toMatchObject({ polling: POLL, records: { recent_max: 10 }, charts: { tones: TONES } });
    expect(ok.body.sections.data_hub.change_days).toBe(30);
    expect(ok.body.sections.panel).toEqual(cur.body.sections.panel);
    const back = await putUiFeatures(admin, { sections: { polling: POLL_SEED, records: RECORDS_SEED, charts: CHARTS_SEED, data_hub: HUB_SEED }, reason: 'Back to the default' });
    expect(back.status).toBe(200);
  });

  it('the fixed lists SiteStatus and AbsenceKind (0849): seeded, critical, and their codes cannot be added, removed or deactivated', async () => {
    for (const [code, n] of [['SiteStatus', 5], ['AbsenceKind', 4]] as const) {
      const r = await db.query('SELECT count(*)::int AS n FROM list_values WHERE catalogue_code = $1 AND is_active', [code]);
      expect(r.rows[0].n).toBe(n);
      const c = await db.query('SELECT critical FROM list_catalogues WHERE code = $1', [code]);
      expect(c.rows[0].critical).toBe(true);
      // as the app role, never the migration superuser (the guard lets migrations write)
      await db.query('SET ROLE pmis_app');
      await expect(db.query('DELETE FROM list_values WHERE catalogue_code = $1', [code])).rejects.toThrow();
      await expect(db.query("INSERT INTO list_values (catalogue_code, code, label_en) VALUES ($1, 'Zzz', 'Zzz')", [code])).rejects.toThrow();
      await expect(db.query('UPDATE list_values SET is_active = false WHERE catalogue_code = $1', [code])).rejects.toThrow();
      await db.query('RESET ROLE');
    }
  });

  it('the setting cannot be written around its door (the app role changes nothing; the guard trigger refuses)', async () => {
    const before = (await db.query("SELECT value FROM settings WHERE key = 'ui.features'")).rows[0]?.value;
    try { await db.query("SET ROLE pmis_app; UPDATE settings SET value = '{}' WHERE key = 'ui.features'"); } catch { /* refused */ }
    await db.query('RESET ROLE');
    expect((await db.query("SELECT value FROM settings WHERE key = 'ui.features'")).rows[0]?.value).toEqual(before);
    try { await db.query("SET ROLE pmis_app; DELETE FROM settings WHERE key = 'ui.features'"); } catch { /* refused */ }
    await db.query('RESET ROLE');
    expect((await db.query("SELECT count(*)::int AS n FROM settings WHERE key = 'ui.features'")).rows[0].n).toBe(before === undefined ? 0 : 1);
  });

  it('the acceptance section (1421): seeded off, checked, closed, saved on its own and put back', async () => {
    const cur = await admin.api.call('get', '/settings/ui-features');
    expect(cur.body.sections.acceptance).toEqual(ACCEPTANCE_SEED);
    const bad = await putUiFeatures(admin, { sections: { acceptance: { fail_opens_snag: 'yes', snag_type_id: 'x', snag_severity: 'low', snag_scope: 'XX', gate_codes: ['G 1'], pass_rate_amber: 101, pass_rate_red: 'a', extra: 1 } }, reason: 'Bad values' });
    expect(bad.status).toBe(422);
    expect(codes(bad)).toEqual(expect.arrayContaining(['/sections/acceptance/fail_opens_snag:invalid', '/sections/acceptance/snag_type_id:invalid', '/sections/acceptance/snag_severity:invalid', '/sections/acceptance/snag_scope:invalid',
      '/sections/acceptance/gate_codes:invalid', '/sections/acceptance/pass_rate_amber:out_of_range', '/sections/acceptance/pass_rate_red:invalid', '/sections/acceptance/extra:unknown_key']));
    const crossed = await putUiFeatures(admin, { sections: { acceptance: { ...ACCEPTANCE_SEED, pass_rate_amber: 70, pass_rate_red: 80 } }, reason: 'Red above amber' });
    expect(crossed.status).toBe(422);
    // A gate code no workflow has: the setting is global, so naming G3 here would block the CW Readiness gate of calc-gates.test.ts while it runs at the same time (CI flake).
    const ON = { ...ACCEPTANCE_SEED, gate_requires_pass: true, gate_codes: ['ZZ_UIF_TEST'], pass_rate_in_report: true, pass_rate_amber: 85, pass_rate_red: 60 };
    const ok = await putUiFeatures(admin, { sections: { acceptance: ON }, reason: 'Turn on the gate and the rate' });
    expect(ok.status).toBe(200);
    expect(ok.body.sections.acceptance).toEqual(ON);
    expect(ok.body.sections.panel).toEqual(cur.body.sections.panel);
    const back = await putUiFeatures(admin, { sections: { acceptance: ACCEPTANCE_SEED }, reason: 'Back to the default' });
    expect(back.status).toBe(200);
    expect(back.body.sections.acceptance).toEqual(ACCEPTANCE_SEED);
  });
});
