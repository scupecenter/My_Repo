# Settings states: batch 15 - Old versions stops confusing a failed read with empty

Spec note for PR #2750, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: Settings states: batch 15 - Old versions stops confusing a failed read with empty
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: no change

## Files
API:
Web:
- `apps/web/src/pages/settings/studio/OldVersions.tsx`
- `apps/web/src/pages/settings/studio/oldVersions.test.tsx`
## Tests
- `apps/web/src/pages/settings/studio/oldVersions.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-04-settings-states-batch15.md`
