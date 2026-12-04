# Settings states: batch 12 - Lists and Register rules stop failing silently

Spec note for PR #2746, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: Settings states: batch 12 - Lists and Register rules stop failing silently
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: no change

## Files
API:
Web:
- `apps/web/src/pages/settings/Lists.tsx`
- `apps/web/src/pages/settings/RegisterColumns.tsx`
- `apps/web/src/pages/settings/RegisterRulesPanel.tsx`
- `apps/web/src/pages/settings/StatesFallback.b12.test.tsx`
## Tests
- `apps/web/src/pages/settings/StatesFallback.b12.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-04-settings-states-batch12.md`
