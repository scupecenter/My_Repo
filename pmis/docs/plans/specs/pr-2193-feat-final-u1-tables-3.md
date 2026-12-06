# PR 2193: FINAL-U1 batch 3: export log, invitations, effective access, custom factors, time in state, share links on Sta

Status: built in this draft PR (branch `feat/final-u1-tables-3`). CI is the gate; the writer of this note ran nothing locally.
Type: Behavior change (API and/or web code).

## What it does
- fix(web): dashboard share created-by cell falls back to empty text
- FINAL-U1 batch 3: export log, invitations, effective access, custom factors, time in state, share links on StandardTable

## Where it changes
Web screens and components:
- `apps/web/src/components/CustomFactorsSettings.tsx`
- `apps/web/src/components/DashboardShare.tsx`
- `apps/web/src/components/EffectiveAccessCard.tsx`
- `apps/web/src/components/ExportLog.tsx`
- `apps/web/src/components/InsightPanels.tsx`
- `apps/web/src/components/InvitationsTab.tsx`

API code:
- none

Migrations:
- none

## Contract and settings
Routes added to the contract: none.
Setting or catalogue keys seen in the diff: `common.edit`.

## Language
New EN keys: 0. New AR keys: 0.

## Tests
- `apps/web/src/pages/accessViews.test.tsx`
- `apps/web/src/pages/templates.test.tsx`

## Not covered
Owner decisions and defaults are those in the code and the PR description. Nothing here replaces CI.
