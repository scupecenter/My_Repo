# Settings states: batch 10 - two panels keep their shape on a failed read

Spec note for PR #2743, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: Settings states: batch 10 - two panels keep their shape on a failed read
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: no change

## Files
API:
Web:
- `apps/web/src/pages/settings/RegisterLinksPanel.test.tsx`
- `apps/web/src/pages/settings/RegisterLinksPanel.tsx`
- `apps/web/src/pages/settings/WorkflowStructure.tsx`
## Tests
- `apps/web/src/pages/settings/RegisterLinksPanel.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-04-settings-states-batch10.md`
