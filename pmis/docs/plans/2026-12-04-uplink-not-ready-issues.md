# Plan: Uplink Site Not Ready as an automatic issue cause

Status (checked against main 2026-12-09): 5 of 5 points executed, 0 open.

Contract 0.15.4991, no migration. Spec `docs/spec/uplink-not-ready-issues.md`.

1. API: `IssueStoppedService.rows` reads the active, unfinished sites whose uplink site is not On-Air and merges one uplink row per site into the task rows (a site with a task row gains the uplink fields).
2. Contract: `IssueStoppedRow` (nullable task fields, `why` value, uplink fields), `counts.uplink_not_ready`, history line 0.15.4991; `schema.d.ts` by hand.
3. Tests: `apps/api/test/issue-task-map.test.ts` (uplink row, closes at On-Air, self and unknown uplink, finished site, merge with a task row, no register record written; CI only).
4. Web: `components/IssueStoppedPanel.tsx` on the Issues register (existing screen, no new page), EN and AR strings, `site_id` on each row for the link, test `pages/issueStoppedPanel.test.tsx`.
5. Docs: spec, HANDOVER row, Arabic changelog fragment, contract history line.

## Done (verified 2026-12-09)

IssueStoppedService + uplink_not_ready in api and contract; 0.15.4991 in contract; test issue-task-map.test.ts; IssueStoppedPanel.tsx wired into the Issues page with i18n; issueStoppedPanel.test.tsx; docs/spec/uplink-not-ready-issues.md; fragment 2026-12-04-uplink-not-ready-issues.md
