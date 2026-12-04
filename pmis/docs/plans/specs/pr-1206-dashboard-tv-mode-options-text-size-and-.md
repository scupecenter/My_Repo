# dashboard: TV mode options, text size and tab rotation off by default (DB-P3)

Spec note for PR #1206, extracted from the diff against its base branch (`feat/db-p2-bignum`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: dashboard: TV mode options, text size and tab rotation off by default (DB-P3)
- Base branch: `feat/db-p2-bignum`
- Size: 14 files changed, 160 insertions(+), 8 deletions(-)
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
- en (11): number_size, size_standard, size_large, size_xlarge, number_size_hint, tv, tv_zoom, tv_rotate, tv_seconds, tv_n_seconds, tv_hint
- ar (11): number_size, size_standard, size_large, size_xlarge, number_size_hint, tv, tv_zoom, tv_rotate, tv_seconds, tv_n_seconds, tv_hint

## Tests added
- TV mode: rotation is off by default, the zoom and the seconds are checked, the next tab wraps (`apps/web/src/lib/dashPrefs.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/DashViewMenu.tsx`
- `apps/web/src/components/Shell.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/dashPrefs.ts`
- `apps/web/src/pages/Dashboard.tsx`
- `apps/web/src/styles/appearance.css`
Tests:
- `apps/web/src/lib/dashPrefs.test.ts`
- `apps/web/src/pages/dashboardView.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-dashboard-tv-mode-options.md`
- `docs/changelog-fragments/2026-12-03-dbp2-number-size.md`
- `docs/spec/dashboard-tv-mode-options.md`
