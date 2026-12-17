# Assign dialog team labels from the catalogue + optional team preselect (items 30.2/30.3)

Spec note for PR #1573, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Assign dialog team labels from the catalogue + optional team preselect (items 30.2/30.3)
- Base branch: `main`
- Size: 14 files changed (prepared on main 78dc04836d38 in wave12 prep; insertions/deletions in the prepared diff)
- Class: Behavior-changing: touches apps/web, contracts
- Migration: none
- Contract (`contracts/openapi.yaml`): changed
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
- en (2): extra_team_preselect, extra_team_preselect_hint
- ar (2): extra_team_preselect, extra_team_preselect_hint

## Tests added
- ${locale}: team status update catalogue teams and off-by-default preselect (`apps/web/e2e/status-team-preselect.spec.ts`)
- AssignDialog team options (item 30.2) (`apps/web/src/components/assignDialog.test.tsx`)
- labels cw/te from the StatusUpdateTeam catalogue and keeps the four enum values (`apps/web/src/components/assignDialog.test.tsx`)
- Item 30.3: team preselect from the poster profile (switch team_preselect, off by default) (`apps/web/src/pages/regionHealth.test.tsx`)
- starts on the first team while the switch is off (the default) (`apps/web/src/pages/regionHealth.test.tsx`)
- starts on the poster own team when the switch is on (`apps/web/src/pages/regionHealth.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/AssignDialog.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/uiExtras.ts`
- `apps/web/src/mocks/db.ts`
- `apps/web/src/pages/StatusUpdates.tsx`
- `contracts/openapi.yaml`
Tests:
- `apps/web/e2e/status-team-preselect.spec.ts`
- `apps/web/src/components/assignDialog.test.tsx`
- `apps/web/src/pages/regionHealth.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-assign-dialog-teams.md`
