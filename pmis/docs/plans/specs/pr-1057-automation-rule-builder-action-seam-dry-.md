# Automation rule builder: action seam, dry-run runner and design

Spec note for PR #1057, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Automation rule builder: action seam, dry-run runner and design
- Base branch: `main`
- Size: 6 files changed, 226 insertions(+)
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
- automation rule runner (`apps/api/test/automation-runner.test.ts`)
- evaluates clauses on the record after the change (`apps/api/test/automation-runner.test.ts`)
- a dry run applies nothing and logs what would happen (`apps/api/test/automation-runner.test.ts`)
- a live run applies, and a failing effect is logged without stopping the event (`apps/api/test/automation-runner.test.ts`)
- skips disabled rules, other registers, other events and unmatched conditions, and logs nothing for them (`apps/api/test/automation-runner.test.ts`)
- reports an action that has no adapter yet, and caps the effects of one event (`apps/api/test/automation-runner.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/src/automation/automation-action.ts`
- `apps/api/src/automation/automation-runner.ts`
Tests:
- `apps/api/test/automation-runner.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-03-automation-rule-builder.md`
