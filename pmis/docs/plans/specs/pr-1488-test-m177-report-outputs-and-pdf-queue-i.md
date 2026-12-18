# test(m177): report outputs and PDF queue in the load test

Spec note for PR #1488, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: test(m177): report outputs and PDF queue in the load test
- Base branch: `main`
- Size: 6 files changed, 127 insertions(+), 15 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web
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
- none

## Files
Code:
- `apps/api/package-lock.json`
- `apps/api/package.json`
- `apps/web/package-lock.json`
Tests:
- `apps/api/test/load-test.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-01-report-load-test.md`
- `docs/ops/load-test.md`
