# fix(web): default-views + calendar-feed cards missing loading/error states

Spec note for PR #2638, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: fix(web): default-views + calendar-feed cards missing loading/error states
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: no change

## Files
API:
Web:
- `apps/web/src/components/CalendarFeedSection.tsx`
- `apps/web/src/components/DefaultViewsSection.tsx`
- `apps/web/src/components/componentsStates.test.tsx`
## Tests
- `apps/web/src/components/componentsStates.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-04-components-states.md`
