# Inbox triage (UX-2)

Status (checked against main 2026-12-09): 6 of 6 points executed, 0 open.

Migration 0945 (db/sql/945_inbox_triage_options.sql), contract 0.15.945. Additive. No table, no endpoint, no permission change.

- **Checked first**: the Inbox already had read/unread, a snooze menu (tomorrow, next Sunday, in a week, a date), tabs and a priority filter (X1, P6); J/K row navigation and the x/e/Enter row keys exist globally (E10, `lib/rowNav.ts`); Approvals already had select boxes and a bulk bar. My day (#782) is a strip on Home and is unchanged.
- **New on the Inbox**: Done (the existing mark-as-read), Later (the existing snooze with one preset), group by record or kind (`lib/inboxTriage.ts`), select all and a bulk bar (Done, Later, mark unread, run per notice through the existing endpoints), keys D, L, U on a focused notice.
- **Row keys**: rows can opt in to J/K/x/Enter with `data-kbrow` (`lib/rowNav.ts`); used on Inbox, Approvals and My Work cards. Approvals keeps its own bulk bar and its server-side checks; nothing there is new.
- **Settings**: `ui.features` section `triage` {keys, later, group, bulk_confirm (default 20, 2 to 500)} in Settings > Screens > Interface. Migration 0945 patches `ui_features_seed()` and `ui_features_validate()` in place, as 0850 did.
- **Confirmation**: `components/BulkConfirm.tsx` (`useBulkConfirm`): a bulk action on more items than `bulk_confirm` asks once first; used on the Inbox bar and the Approvals bulk bar (Pass, Approve). The Approvals action and its server-side checks are unchanged.
- **Tests**: `inboxTriage.test.tsx`, `lib/inboxTriage.test.ts`, browser e2e `e2e/inbox-triage.spec.ts` (EN/AR), API `ui-features.test.ts` (seed).
- **Not built**: a bulk action on My Work (it has no row selection or bulk action today; the action to offer is not decided), grouping by site name (a notice carries the record type and id, not the site name), server-side Done state.

## Done (verified 2026-12-09)

- 0945_inbox_triage_options + mirror db/sql/945
- lib/inboxTriage.ts + lib/inboxTriage.test.ts
- e2e inbox-triage.spec.ts
- components/BulkConfirm.tsx
- lib/rowNav.ts
