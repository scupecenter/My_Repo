# feat(web): StandardTable rowActions prop for the LI-7 hover bar

Spec note for PR #2200, written from the diff of its own commits (not already on main or on its base branch `main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: feat(web): StandardTable rowActions prop for the LI-7 hover bar
- Head branch: `feat/li7-row-actions-prop`; base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Own commits: 1
  - 0b342d3349 feat(web): StandardTable rowActions prop (LI-7 per-row quick actions, default off)

## Files
API:
- none

Web:
- `apps/web/src/components/StandardTable.tsx`

Database:
- none

Tests:
- `apps/web/src/components/standardTableRowActions.test.tsx`

Docs:
- `docs/changelog-fragments/2026-12-03-row-quick-table-prop.md`

Other:
- none

## Not done
- Anything not listed in the files above. No behaviour beyond the diff is specified here.
- Open questions the PR does not settle are for the owner to add under this heading.
