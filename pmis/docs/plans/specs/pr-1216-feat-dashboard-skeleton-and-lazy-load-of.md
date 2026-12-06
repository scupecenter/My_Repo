# feat(dashboard): skeleton and lazy load of cards (DB-P6)

Spec note for PR #1216, extracted from the diff against its base branch (`feat/db-p4-views`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(dashboard): skeleton and lazy load of cards (DB-P6)
- Base branch: `feat/db-p4-views`
- Size: 22 files changed, 323 insertions(+), 18 deletions(-)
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
- en (13): number_size, size_standard, size_large, size_xlarge, number_size_hint, lazy, lazy_hint, tv, tv_zoom, tv_rotate, tv_seconds, tv_n_seconds, tv_hint
- ar (13): number_size, size_standard, size_large, size_xlarge, number_size_hint, tv, tv_zoom, lazy, lazy_hint, tv_rotate, tv_seconds, tv_n_seconds, tv_hint

## Tests added
- LazyBlock (DB-P6) (`apps/web/src/components/LazyBlock.test.tsx`)
- shows a skeleton and mounts the card only when it comes into view (`apps/web/src/components/LazyBlock.test.tsx`)
- mounts at once when eager or without IntersectionObserver (`apps/web/src/components/LazyBlock.test.tsx`)
- TV mode: rotation is off by default, the zoom and the seconds are checked, the next tab wraps (`apps/web/src/lib/dashPrefs.test.ts`)
- saved dashboard view keys (DB-P4) (`apps/web/src/pages/dashboardViewLayout.test.ts`)
- keeps the card order and hidden cards of the tab, as copies (`apps/web/src/pages/dashboardViewLayout.test.ts`)
- reads a saved layout only when it is two lists of codes (`apps/web/src/pages/dashboardViewLayout.test.ts`)
- the tab and the look of a view are checked before use (`apps/web/src/pages/dashboardViewLayout.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/DashViewMenu.tsx`
- `apps/web/src/components/LazyBlock.tsx`
- `apps/web/src/components/Shell.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/dashPrefs.ts`
- `apps/web/src/pages/Dashboard.tsx`
- `apps/web/src/pages/dashboardLayout.ts`
- `apps/web/src/styles/appearance.css`
Tests:
- `apps/web/src/components/LazyBlock.test.tsx`
- `apps/web/src/lib/dashPrefs.test.ts`
- `apps/web/src/pages/dashboardView.test.tsx`
- `apps/web/src/pages/dashboardViewLayout.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-02-dashboard-saved-views-tab-look.md`
- `docs/changelog-fragments/2026-12-02-dashboard-tv-mode-options.md`
- `docs/changelog-fragments/2026-12-03-dbp2-number-size.md`
- `docs/changelog-fragments/2026-12-03-dbp6-lazy-cards.md`
- `docs/spec/dashboard-saved-views-tab-look.md`
- `docs/spec/dashboard-tv-mode-options.md`
