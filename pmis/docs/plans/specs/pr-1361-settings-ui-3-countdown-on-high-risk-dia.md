# Settings UI 3: countdown on high-risk dialogs (stacked on #1359)

Spec note for PR #1361, extracted from the diff against its base branch (`settings-ui/shared-components`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Settings UI 3: countdown on high-risk dialogs (stacked on #1359)
- Base branch: `settings-ui/shared-components`
- Size: 9 files changed, 80 insertions(+), 19 deletions(-)
- Class: Behavior-changing: touches apps/web
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: unchanged

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- dr.run_title
- dr.run

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- FormDialog highRisk (`apps/web/src/components/highRiskDialog.test.tsx`)
- OK counts down, Cancel has the focus, then OK turns red and submits (`apps/web/src/components/highRiskDialog.test.tsx`)
- the length comes from Settings; 0 turns the wait off (`apps/web/src/components/highRiskDialog.test.tsx`)
- a normal dialog never waits (`apps/web/src/components/highRiskDialog.test.tsx`)

## Files
Code:
- `apps/web/src/components/CountdownConfirm.tsx`
- `apps/web/src/components/FormDialog.tsx`
- `apps/web/src/lib/useCountdown.ts`
- `apps/web/src/pages/Users.tsx`
- `apps/web/src/pages/settings/DataReset.tsx`
Tests:
- `apps/web/src/components/highRiskDialog.test.tsx`
- `apps/web/src/pages/dataReset.test.tsx`
- `apps/web/src/pages/phase3b.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-30-settings-ui-high-risk-countdown.md`
