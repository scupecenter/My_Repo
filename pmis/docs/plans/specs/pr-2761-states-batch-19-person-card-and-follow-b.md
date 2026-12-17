# States: batch 19 - person card and Follow button stop mislabeling a failed read

Spec note for PR #2761, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: States: batch 19 - person card and Follow button stop mislabeling a failed read
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: no change

## Files
API:
Web:
- `apps/web/src/components/FollowButton.tsx`
- `apps/web/src/components/PersonTag.tsx`
## Tests
- `apps/web/src/components/statesB19.test.tsx`
- `apps/web/src/components/statesB19Follow.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-04-settings-states-batch19.md`
