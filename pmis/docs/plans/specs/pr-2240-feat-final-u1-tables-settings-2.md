# PR 2240: FINAL-U1 settings batch 2: 10 settings pages on StandardTable

Status: built in this draft PR (branch `feat/final-u1-tables-settings-2`). CI is the gate; the writer of this note ran nothing locally.
Type: Behavior change (API and/or web code).

## What it does
- FINAL-U1 settings batch 2: 10 settings pages on StandardTable

## Where it changes
Web screens and components:
- `apps/web/src/pages/settings/GecolHlcCounts.tsx`
- `apps/web/src/pages/settings/IssueTaskMap.tsx`
- `apps/web/src/pages/settings/ItemColumns.tsx`
- `apps/web/src/pages/settings/NumberSequences.tsx`
- `apps/web/src/pages/settings/OutboundSettings.tsx`
- `apps/web/src/pages/settings/RecycleBin.tsx`
- `apps/web/src/pages/settings/RegisterStatePanel.tsx`
- `apps/web/src/pages/settings/Rules.tsx`
- `apps/web/src/pages/settings/SequenceSettings.tsx`
- `apps/web/src/pages/settings/SystemHealth.tsx`

API code:
- none

Migrations:
- none

## Contract and settings
Routes added to the contract: none.
Setting or catalogue keys seen in the diff: `common.edit`, `common.reason`, `health.job`, `health.outcome`, `health.started`, `itemcols.code`, `itemcols.down`, `itemcols.empty`.

## Language
New EN keys: 0. New AR keys: 0.

## Tests
- none

## Not covered
Owner decisions and defaults are those in the code and the PR description. Nothing here replaces CI.
