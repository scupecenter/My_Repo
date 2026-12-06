# Links on a weekly status update: the switch (links gap 28, reconciled with A1-18)

Migration 5146, contract 0.15.5146. Plan: `docs/plans/2026-12-03-status-update-site.md`.

## Requirement
A weekly status update may name its site, task and issue (A1-18, migration 5130, PR #2976). This is off by default: the guarded setting `status.site_link` must be turned on before a link can be written.

## Reconciliation (2026-12-05)
PR #2084 first added its own `status_updates.site_id` (migration 4230). A1-18 owns the columns and the validation now, so migration 4230 and its recreated doors are dropped and the switch is rebuilt on top of 5130 (ruling of the main agent, 2026-12-05).

## Rules
- Columns `site_id`, `task_id`, `issue_id` and the visibility checks are those of 5130. This migration adds no column.
- Guarded setting `status.site_link` {enabled}, seeded false; changed only by `admin_set_status_site_link` (System Admin or all-regions delegate of admin.settings, reason, If-Match, audit `status_site_link_update`). Insert, update and delete guards cover the key.
- `x_status_link_gate` is called by `x_status_post` and `x_status_edit` (patched in place, idempotent). While the switch is off a site is refused (403 `action_forbidden`); clearing links is always allowed. On a region update a site of another region is refused (422 `/site_id`).
- No new permission key, role or table. Reads and the `site_id` filter are unchanged.

## API and web
`GET/PUT /settings/status-site-link`. The link fields (site, task, issue) of the Weekly status dialog and the site filter show only while the switch is on; the chips of an already linked update always show. The switch is in Settings > Screens > Weekly status.

## Tests
`apps/api/test/x-status-site.test.ts`, `apps/web/src/pages/statusSiteLink.test.tsx`, `apps/web/src/pages/StatusUpdates.test.tsx`.

## Follow-up 5147 (task and issue)
`x_status_link_gate` already took the task and the issue, but the doors passed NULL for them, so a task or issue link was accepted while the switch was off. Migration 5147 (mirror `db/sql/5147_status_link_task_issue.sql`) patches the two calls in place (anchored, idempotent) to pass `p_task` and `p_issue`. While off, a site, task or issue is refused 403 `action_forbidden`; clearing is always allowed. No table, column, setting, permission key or grant. The web dialog already hides all three fields while off.
