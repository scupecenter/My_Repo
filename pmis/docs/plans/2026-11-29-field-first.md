# Phone layout (UX-5, part 1)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `pmis/HANDOVER.md` for current behavior.

Migration 0946 (db/sql/946_field_first_options.sql), contract 0.15.946. Additive. No table, no endpoint, no permission change.

- **Checked first**: Field mode (0411) already has its own bottom tabs inside the Field page; the shell had a drawer menu on phones, `CardSwipe` for card actions and a "+" quick-create in the top bar. This PR reuses the menu (`visibleNavItems`) and `QuickCreate`.
- **New**: `BottomTabBar` (main screens taken only from the menu the person already has, plus More that opens the drawer), `PullToRefresh` (touch only; refetches the active queries; ignores gestures that start in a field, dialog or menu), and the one-hand option that places `QuickCreate` in the middle of the bar. All on the shell, phones only (`md:hidden`).
- **Settings**: `ui.features` section `field_first` {tab_bar, pull_refresh, one_hand}, all off by default, in Settings > Screens > Interface. Migration 0946 patches `ui_features_seed()` and `ui_features_validate()` in place, as 0850 did.
- **Tests**: `BottomTabBar.test.tsx`, `PullToRefresh.test.tsx`, Playwright `e2e/field-first.spec.ts` (EN/AR), API `ui-features.test.ts` (seed).
- **Follow-up (rollout check)**: the Field page (`pages/Field.tsx`) already has its own bottom tabs, so the shell bar steps aside on `/field` instead of stacking on it; toasts sit above the bar on phones (`html[data-tabbar]`, set by the Shell while the bar shows). Checked and unchanged: the other pages have no fixed bottom bar; dialogs, drawers and fields are skipped by pull to refresh; the main area keeps its bottom padding while the bar shows. Test: `components/shellTabBar.test.tsx`.
- **Not in this PR (next)**: stepper entry with save-and-resume and conditional fields (now in #912). Conditions based on a person's role are not built (UX-4 is gated).
