# FT-11 — Notification grouping by source record (0.15.4257)

- Date: 2026-12-05. Base: main `2e65a94696`.
- Review: features best-practice review (`features-best-practice-review-2026-12-05.md`, FT-11, P1).
  ClickUp Inbox groups notifications from the same task, Doc or List into one row, grouped by date
  (Today / Yesterday / Last week / Older). Our inbox sorted a flat list by priority
  (`Inbox.tsx`, `byPriority`); a busy site day showed N separate rows for N events on the same
  snag or task. Snooze is present and is not rebuilt.

## What it does

- `GET /notifications/grouped` (`listNotificationGroups`): the caller's visible notifications in
  one group per source record — a task (`task_id`), else a link, else one personal group — newest
  group first. Each group carries its key, `entity_type` / `entity_id`, `link`, the title of its
  latest notification, `count`, `unread_count`, `latest_at`, the date bucket of its latest item
  (`today`, `yesterday`, `last_week`, `older`; Tripoli days) and its `items`, newest first.
- Same visibility and filters as `GET /notifications` (`unread_only`, `snoozed`, `kind`): a
  notification the caller can no longer read is left out of its group, its count and its title.
  The answer covers the 200 most recent visible notifications and returns at most `limit` groups
  (default 20). No migration, no table, no permission key, no role, no grant change. Read, unread
  and snooze stay per notification; grouping writes nothing and changes no rule.
- Web: one Group by control in the Inbox (`?group=record|kind|none`). `record` is the grouped view of this PR (server groups, date buckets) and is the default; `kind` and `none` are the flat list, with or without kind headers (UX-2). `?view=flat` from older links means `none`. The UX-2 triage (select boxes and bulk bar, Done and Later buttons, d / l / u keys) works on the rows of every view.

## Files

- API: `apps/api/src/notifications/notifications.service.ts` (`grouped`, shared `listFilters`),
  `apps/api/src/notifications/notifications.controller.ts` (`GET /notifications/grouped`).
- Contract: `contracts/openapi.yaml` (changelog 0.15.4257, path, `NotificationGroup` schema);
  `apps/web/src/api/schema.d.ts` (regenerated shape, edited by hand — no `npm run gen:api` on this VM);
  `apps/web/src/api/types.ts` (`NotificationGroup`).
- Web: `apps/web/src/api/x.ts` (`useGroupedInbox`, `enabled` on `useInbox`),
  `apps/web/src/components/InboxGroups.tsx` (new), `apps/web/src/components/InboxRow.tsx` (new,
  the row + snooze menu moved out of `Inbox.tsx`), `apps/web/src/pages/Inbox.tsx` (one Group by control, triage state),
  `apps/web/src/i18n/en.json` + `ar.json` (group_count, group_expand,
  group_collapse, grouped_hint, bucket_today/yesterday/last_week/older).

## Tests (CI)

- API `apps/api/test/x-inbox.test.ts`: 401 without a session; 422 on a bad kind/snoozed/limit;
  one task → one group with count 2, newest first, latest title, read-one drops `unread_count`;
  same link → one group, different links apart; buckets by Tripoli day (noon N days ago);
  `kind` and `unread_only` filters; a task group disappears with its region, count and title.
- Web `apps/web/src/components/InboxGroups.test.tsx`: one row per group with its count under the
  right bucket heading; members hidden until expanded, then shown with the row actions.

## Not covered

- No per-group mark-all-read (each notification is still marked on its own row); no push or
  e-mail digest change; no change to which notifications are written.
