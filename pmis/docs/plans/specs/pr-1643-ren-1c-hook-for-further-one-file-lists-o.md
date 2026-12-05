# REN-1c: hook for further one-file lists on the scheduled export

Spec note for PR #1643, extracted from the diff against its base branch (`spec/expiry-export`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: REN-1c: hook for further one-file lists on the scheduled export
- Base branch: `spec/expiry-export`
- Size: 6 files changed, 39 insertions(+), 14 deletions(-)
- Class: Behavior-changing: touches apps/api, contracts
- Migration: none
- Contract (`contracts/openapi.yaml`): changed
- Strings: unchanged

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- none

## Files
Code:
- `HANDOVER.md`
- `apps/api/src/exports/expiry-pack.service.ts`
- `apps/api/src/exports/export-schedules.service.ts`
- `apps/api/src/exports/master-export.service.ts`
- `contracts/openapi.yaml`
Tests:
- none
Docs:
- `docs/ops/scheduled-exports.md`
