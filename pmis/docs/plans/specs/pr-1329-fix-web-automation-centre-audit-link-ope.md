# fix(web): Automation Centre audit link opens the audit log, not a dead link

Spec note for PR #1329, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: fix(web): Automation Centre audit link opens the audit log, not a dead link
- Base branch: `main`
- Size: 3 files changed, 7 insertions(+), 2 deletions(-)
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
- automation.audit_link

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- none

## Files
Code:
- `apps/web/src/pages/settings/AutomationCentre.tsx`
Tests:
- `apps/web/src/pages/settings/AutomationCentre.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-30-automation-audit-link.md`
