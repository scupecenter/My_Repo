# docs(e2e): customer doc and e2e spec for time tracking (follow-up to #1541)

Spec note for PR #1804, extracted from the diff against its base branch (`eng12`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: docs(e2e): customer doc and e2e spec for time tracking (follow-up to #1541)
- Base branch: `eng12`
- Size: 7 files changed, 98 insertions(+), 8 deletions(-)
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
- time tracking: setting and timesheet (${c.locale}, ${c.w}px) (`apps/web/e2e/time-tracking.spec.ts`)

## Files
Code:
- `HANDOVER.md`
Tests:
- `apps/api/test/ui-features.test.ts`
- `apps/web/e2e/time-tracking.spec.ts`
Docs:
- `docs/changelog-fragments/2026-12-02-time-tracking-e2e-doc.md`
- `docs/customer/README.md`
