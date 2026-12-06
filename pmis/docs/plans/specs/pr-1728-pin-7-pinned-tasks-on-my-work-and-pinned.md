# PIN-7: pinned tasks on My Work and pinned site rows on the Daily Plan

Spec note for PR #1728, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: PIN-7: pinned tasks on My Work and pinned site rows on the Daily Plan
- Base branch: `main`
- Size: 15 files changed, 276 insertions(+), 9 deletions(-)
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
- en (2): extra_pinned_tasks, extra_pinned_tasks_hint
- ar (2): extra_pinned_tasks, extra_pinned_tasks_hint

## Tests added
- rowPins (`apps/web/src/lib/rowPins.test.ts`)
- builds profile pin keys the server accepts, apart from the other pins (`apps/web/src/lib/rowPins.test.ts`)
- reads the pins an earlier version kept in this browser (to move them into the profile) (`apps/web/src/lib/rowPins.test.ts`)
- orders pinned rows first, each group in its current order (`apps/web/src/lib/rowPins.test.ts`)
- ui extra pinned_tasks (`apps/web/src/lib/uiExtras.pinned-tasks.test.ts`)
- is a listed option with its default and does not change the older options (`apps/web/src/lib/uiExtras.pinned-tasks.test.ts`)
- switches on and off for the person (`apps/web/src/lib/uiExtras.pinned-tasks.test.ts`)
- Pinned rows (PIN-7) (`apps/web/src/pages/pinnedRows.test.tsx`)
- My Work: pinning a task moves it to the top of its bucket and keeps it there (`apps/web/src/pages/pinnedRows.test.tsx`)
- Daily Plan: pinning a site row moves it to the top of the plan and survives a rerender (`apps/web/src/pages/pinnedRows.test.tsx`)
- moves the pins this browser kept before into the profile once (`apps/web/src/pages/pinnedRows.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/PinButton.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/pinKeys.ts`
- `apps/web/src/lib/rowPins.ts`
- `apps/web/src/lib/uiExtras.ts`
- `apps/web/src/pages/DailyPlan.tsx`
- `apps/web/src/pages/MyWork.tsx`
Tests:
- `apps/web/src/lib/rowPins.test.ts`
- `apps/web/src/lib/uiExtras.pinned-tasks.test.ts`
- `apps/web/src/pages/pinnedRows.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-pinned-rows.md`
- `docs/customer/pinned-rows.md`
- `docs/ops/pinned-rows.md`
