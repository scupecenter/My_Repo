# Settings states: batch 11 - five more panels keep their shape on a failed read

Spec note for PR #2744, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: Settings states: batch 11 - five more panels keep their shape on a failed read
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: no change

## Files
API:
Web:
- `apps/web/src/pages/settings/Calendar.tsx`
- `apps/web/src/pages/settings/CustomWidgets.tsx`
- `apps/web/src/pages/settings/FinanceReadersPanel.tsx`
- `apps/web/src/pages/settings/StatesFallback.b11.test.tsx`
- `apps/web/src/pages/settings/TargetPolicyPanel.tsx`
## Tests
- `apps/web/src/pages/settings/StatesFallback.b11.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-04-settings-states-batch11.md`
