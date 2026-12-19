# feat(registers): grid Excel c1+c2 (re-land) - range paste/fill on register grids

Spec note for PR #1699, extracted from the diff against its base branch (`feat/xl-grid-excel-b3b4`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(registers): grid Excel c1+c2 (re-land) - range paste/fill on register grids
- Base branch: `feat/xl-grid-excel-b3b4`
- Size: 10 files changed, 247 insertions(+), 6 deletions(-)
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
- en (1): range_done
- ar (1): range_done

## Tests added
- ${c.locale}/${c.theme} (`apps/web/e2e/register-grid-range-paste.spec.ts`)
- a pasted block saves the editable cells and skips the rest (`apps/web/e2e/register-grid-range-paste.spec.ts`)
- a read-only user pastes nothing (`apps/web/e2e/register-grid-range-paste.spec.ts`)
- pastedNumber (`apps/web/src/lib/rangePaste.test.ts`)
- reads the plain and the grouped forms (`apps/web/src/lib/rangePaste.test.ts`)
- reads the displayed Arabic-Indic form and a trailing percent (`apps/web/src/lib/rangePaste.test.ts`)
- rejects a text that is no number (`apps/web/src/lib/rangePaste.test.ts`)
- pastedDate (`apps/web/src/lib/rangePaste.test.ts`)
- keeps an ISO day and rejects the rest (`apps/web/src/lib/rangePaste.test.ts`)
- pastedList (`apps/web/src/lib/rangePaste.test.ts`)
- matches the value and the labels (`apps/web/src/lib/rangePaste.test.ts`)
- rejects an unknown option (`apps/web/src/lib/rangePaste.test.ts`)
- keeps the typed text of a list without options or one that accepts another value (`apps/web/src/lib/rangePaste.test.ts`)
- pastedValue (`apps/web/src/lib/rangePaste.test.ts`)
- routes by the field type and keeps text as it is (`apps/web/src/lib/rangePaste.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/rangePaste.ts`
- `apps/web/src/pages/Register.tsx`
Tests:
- `apps/web/e2e/register-grid-range-paste.spec.ts`
- `apps/web/src/lib/rangePaste.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-01-register-range-paste.md`
- `docs/customer/README.md`
- `docs/customer/register-range-paste.md`
