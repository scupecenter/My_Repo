# DB-P3: TV mode text size and optional tab rotation

Spec note for PR #1611, extracted from the diff against its base branch (`dbp2-number-size`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: DB-P3: TV mode text size and optional tab rotation
- Base branch: `dbp2-number-size`
- Size: 11 files changed, 95 insertions(+), 6 deletions(-)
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
- none

## Strings added (key names)
- en (6): tv, tv_zoom, tv_rotate, tv_seconds, tv_n_seconds, tv_hint
- ar (6): tv, tv_zoom, tv_rotate, tv_seconds, tv_n_seconds, tv_hint

## Tests added
- TV mode: rotation is off by default, the zoom and the seconds are checked, the next tab wraps (`apps/web/src/lib/dashPrefs.test.ts`)

## Files
Code:
- `apps/web/src/components/DashViewMenu.tsx`
- `apps/web/src/components/Shell.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/dashPrefs.ts`
- `apps/web/src/pages/Dashboard.tsx`
Tests:
- `apps/web/src/lib/dashPrefs.test.ts`
- `apps/web/src/pages/dashboardView.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-dashboard-tv-mode.md`
- `docs/reference/relations-map.md`
- `docs/spec/dashboard-tv-mode.md`
