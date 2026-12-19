# FR-12 slice 2 batch 6: sequence, coverage, register states and health on the shared table

Spec note for PR #1364, extracted from the diff against its base branch (`feat/fr12-tablekit-5`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: FR-12 slice 2 batch 6: sequence, coverage, register states and health on the shared table
- Base branch: `feat/fr12-tablekit-5`
- Size: 8 files changed, 102 insertions(+), 74 deletions(-)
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
- regstate.register
- regstate.hidden
- regstate.records
- regstate.enabled
- common.yes
- common.no
- regstate.enabled_aria
- regstate.locked
- regstate.unlock_aria
- regstate.lock_aria
- regstate.reason
- regstate.empty
- studio.seq_version
- studio.seq_live
- studio.seq_status
- studio.lock_mode
- tstd.empty
- health.job
- health.outcome
- health.started
- health.jobs_empty

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- Settings screens on the shared table, batch 6 (`apps/web/src/pages/settings/settingsTable6.test.tsx`)
- lists the workflow versions as table rows (`apps/web/src/pages/settings/settingsTable6.test.tsx`)
- lists the matrix coverage gaps as table rows (`apps/web/src/pages/settings/settingsTable6.test.tsx`)
- lists the register states as table rows (`apps/web/src/pages/settings/settingsTable6.test.tsx`)
- lists the job health as table rows (`apps/web/src/pages/settings/settingsTable6.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/pages/settings/MatrixCoverage.tsx`
- `apps/web/src/pages/settings/RegisterStatePanel.tsx`
- `apps/web/src/pages/settings/SequenceSettings.tsx`
- `apps/web/src/pages/settings/SystemHealth.tsx`
Tests:
- `apps/web/src/pages/matrixCoverage.test.tsx`
- `apps/web/src/pages/settings/settingsTable6.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-30-settings-table-6.md`
