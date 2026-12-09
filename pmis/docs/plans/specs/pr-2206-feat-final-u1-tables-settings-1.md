# PR 2206: FINAL-U1 settings batch 1: 10 settings pages on StandardTable

Status: built in this draft PR (branch `feat/final-u1-tables-settings-1`). CI is the gate; the writer of this note ran nothing locally.
Type: Behavior change (API and/or web code).

## What it does
- FINAL-U1 settings batch 1: 10 settings pages on StandardTable

## Where it changes
Web screens and components:
- `apps/web/src/pages/settings/AccessReview.tsx`
- `apps/web/src/pages/settings/AlertRules.tsx`
- `apps/web/src/pages/settings/ApprovalLevels.tsx`
- `apps/web/src/pages/settings/AutomationCentre.tsx`
- `apps/web/src/pages/settings/Calendar.tsx`
- `apps/web/src/pages/settings/CustomRegisters.tsx`
- `apps/web/src/pages/settings/DataReset.tsx`
- `apps/web/src/pages/settings/DocumentLibrary.tsx`
- `apps/web/src/pages/settings/ExportSchedules.tsx`
- `apps/web/src/pages/settings/FormTemplates.tsx`

API code:
- none

Migrations:
- none

## Contract and settings
Routes added to the contract: none.
Setting or catalogue keys seen in the diff: `accrev.col_actions`, `accrev.col_admin`, `accrev.col_user`, `accrev.empty`, `accrev.no`, `accrev.yes`, `automation.col_actor`, `automation.col_fired`.

## Language
New EN keys: 0. New AR keys: 0.

## Tests
- `apps/web/src/pages/exportSchedules.test.tsx`
- `apps/web/src/pages/settings/AccessTransparency.test.tsx`
- `apps/web/src/pages/settings/ApprovalLevels.test.tsx`

## Not covered
Owner decisions and defaults are those in the code and the PR description. Nothing here replaces CI.
