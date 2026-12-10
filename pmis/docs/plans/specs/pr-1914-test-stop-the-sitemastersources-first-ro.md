# test: stop the siteMasterSources first-row wait from flaking on a loaded runner

Spec note for PR #1914, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: test: stop the siteMasterSources first-row wait from flaking on a loaded runner
- Base branch: `main`
- Size: 5 files changed, 39 insertions(+), 4 deletions(-)
- Class: No runtime change beyond strings and docs.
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
- `HANDOVER.md`
Tests:
- `apps/web/src/pages/siteMasterSources.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-site-master-sources-deflake.md`
