# Phone layout (UX-5, part 1)

Status (checked against main 2026-12-09): 6 of 7 points executed, 1 open.

## Open points (checked 2026-12-09 against main 554222c87aaa)

1. Follow-up named as not in this PR: stepper entry with save-and-resume (#912); role-based conditions (UX-4 gated). Missing: stepper is tracked elsewhere (#912); role-conditioned fields are explicitly not built (UX-4 gated), so this tail is unexecuted



Migration 0946 (db/sql/946_field_first_options.sql), contract 0.15.946. Additive. No table, no endpoint, no permission change.

- **Checked first**: Field mode (0411) already has its own bottom tabs inside the Field page; the shell had a drawer menu on phones, `CardSwipe` for card actions and a "+" quick-create in the top bar. This PR reuses the menu (`visibleNavItems`) and `QuickCreate`.
- **New**: `BottomTabBar` (main screens taken only from the menu the person already has, plus More that opens the drawer), `PullToRefresh` (touch only; refetches the active queries; ignores gestures that start in a field, dialog or menu), and the one-hand option that places `QuickCreate` in the middle of the bar. All on the shell, phones only (`md:hidden`).
- **Settings**: `ui.features` section `field_first` {tab_bar, pull_refresh, one_hand}, all off by default, in Settings > Screens > Interface. Migration 0946 patches `ui_features_seed()` and `ui_features_validate()` in place, as 0850 did.
- **Tests**: `BottomTabBar.test.tsx`, `PullToRefresh.test.tsx`, browser test `e2e/field-first.spec.ts` (EN/AR), API `ui-features.test.ts` (seed).
- **Follow-up (rollout check)**: the Field page (`pages/Field.tsx`) already has its own bottom tabs, so the shell bar steps aside on `/field` instead of stacking on it; toasts sit above the bar on phones (`html[data-tabbar]`, set by the Shell while the bar shows). Checked and unchanged: the other pages have no fixed bottom bar; dialogs, drawers and fields are skipped by pull to refresh; the main area keeps its bottom padding while the bar shows. Test: `components/shellTabBar.test.tsx`.
- **Not in this PR (next)**: stepper entry with save-and-resume and conditional fields (now in #912). Conditions based on a person's role are not built (UX-4 is gated).


## Done (verified 2026-12-09)

| # | point | evidence |
|---|---|---|
| 1 | Migration 0946 patches ui_features_seed() and ui_features_validate() with field_first {tab_bar, pull_refresh, one_hand}, all off | 0946_field_first_options; ui-features.test.ts |
| 2 | BottomTabBar from the existing menu plus More that opens the drawer | components/BottomTabBar.tsx and test |
| 3 | PullToRefresh, touch only, ignores gestures in a field, dialog or menu | components/PullToRefresh.tsx and test |
| 4 | One-hand option places QuickCreate in the middle of the bar | BottomTabBar.tsx one_hand |
| 5 | Settings > Screens > Interface entry | ui.features field_first in migration 0946 |
| 6 | browser test field-first spec (EN/AR) and shell tab bar follow-up (steps aside on /field, toasts above bar) | apps/web/e2e/field-first.spec.ts; components/shellTabBar.test.tsx |
