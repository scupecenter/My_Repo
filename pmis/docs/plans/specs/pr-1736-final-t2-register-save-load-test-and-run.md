# FINAL-T2: register save load test and run guide

Spec note for PR #1736, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: FINAL-T2: register save load test and run guide
- Base branch: `main`
- Size: 7 files changed (prepared on main 0b9d15be653d in wave11 prep; insertions/deletions in the prepared diff)
- Class: Behavior-changing: touches apps/api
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
- none

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- create, change and submit from many users at the same time: p95 under 2 s, no failed save, triggers under the cap (`apps/api/test/load-register-save.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/package.json`
Tests:
- `apps/api/test/load-register-save.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-02-register-save-load.md`
- `docs/ops/trigger-load.md`
