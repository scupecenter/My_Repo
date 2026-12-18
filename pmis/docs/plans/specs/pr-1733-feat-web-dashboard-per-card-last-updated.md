# feat(web): dashboard per-card last updated and number source, Settings switch (DB-5 second part), stacked on #1044

Spec note for PR #1733, extracted from the diff against its base branch (`feat/dash-refresh`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(web): dashboard per-card last updated and number source, Settings switch (DB-5 second part), stacked on #1044
- Base branch: `feat/dash-refresh`
- Size: 10 files changed, 150 insertions(+), 2 deletions(-)
- Class: Behavior-changing: touches apps/web
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- dash.refresh.prefs_title
- dash.refresh.stamp_show
- dash.refresh.auto
- dash.refresh.off
- dash.refresh.every
- dash.refresh.stamp_note

## Strings added (key names)
- en (9): every, stamp, stamp_dash, stamp_ops, stamp_map, stamp_phase, stamp_show, stamp_note, prefs_title
- ar (9): every, stamp, stamp_dash, stamp_ops, stamp_map, stamp_phase, stamp_show, stamp_note, prefs_title

## Tests added
- Dashboard per-card source stamp (DB-5) (`apps/web/src/pages/dashboardStamp.test.tsx`)
- is on by default and picks the source family by card (`apps/web/src/pages/dashboardStamp.test.tsx`)
- shows the stamp once a live query has loaded, and the Settings switch hides it (`apps/web/src/pages/dashboardStamp.test.tsx`)

## Files
Code:
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/dashboardBits.tsx`
- `apps/web/src/pages/dashboardStamp.tsx`
- `apps/web/src/pages/settings/DashStampSettings.tsx`
- `apps/web/src/pages/settings/DashboardSettings.tsx`
Tests:
- `apps/web/src/pages/dashboardStamp.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-dashboard-card-stamp.md`
- `docs/customer/dash-cards-and-tabs.md`
- `docs/spec/dashboard-refresh.md`
