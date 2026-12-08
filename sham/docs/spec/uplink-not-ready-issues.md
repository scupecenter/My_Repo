# Uplink Site Not Ready as an automatic issue cause

Source: owner request 2026-12-04, "Uplink site not ready as an issue cause, with automatic issues for all in-delivery sites".

## What exists (reused)
- The BlockerReason list value "Uplink Site Not Ready" (migration 0168, first reason) and the IssueCategory list.
- The derived "stopped at" rows (`GET /issues/stopped-rows`, migration 0171, owner decision 2026-11-26): computed from the live data, never stored, closed by themselves when the cause is gone, one row per stopped site.
- The site field Uplink Site (Master L), a site code of the file, and the On-Air milestone (task MS6, state approved).

## What changes
- An active site that is not completed or cancelled and whose own MS6 is not approved, and whose Uplink Site names another site of the file whose MS6 is not approved, is stopped by "Uplink Site Not Ready". Category `Telecom`, reason `Uplink Site Not Ready`, `why` `uplink_not_ready`.
- One row per site, which is the dedup rule: a site that already has a late or blocked task keeps that row and gains `uplink_not_ready: true`, `uplink_site_code` and `uplink_site_name`; any other such site gets an uplink-only row (task fields null).
- The row closes by itself when the uplink site reaches On-Air, when the site finishes or is cancelled, or when its Uplink Site is changed. A value that is empty, names the site itself or names no site of the file gives no row (it cannot be judged).
- `counts.uplink_not_ready` counts them. The caller's Issues regions apply as before.

## Decision
The issues are computed, not written into the Issue register. This keeps the 0171 rule (no hidden writes, no duplicates, nothing to clean up) and needs no table, setting or permission. A stored issue record per site (owner, issue number, status, notes) is a later choice for the owner; it would need a job, a dedup key and a close rule on top of this feed.

## Limits
- Category and reason are fixed for this cause in this change; the editable map `issue-task-map` stays task based.
- No migration, no table, no route, no permission key, no Settings key.
- No new page. The rows show in a read-only, collapsible panel at the top of the existing Issues register (`IssueStoppedPanel`): one line per site with its cause, category and reason, and a chip for the uplink site. Nothing is edited there. It is hidden when there is no row or the caller may not read the feed.
