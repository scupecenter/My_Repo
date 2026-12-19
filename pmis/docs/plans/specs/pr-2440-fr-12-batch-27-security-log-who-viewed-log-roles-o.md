# FR-12 batch 27 (Security log, Who-viewed log, Roles on StandardTable)

Spec note for PR #2440, written from the diff of its own commits (not already on main or on its base branch `feat/fr12-tablekit-26`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: FR-12 batch 27 (Security log, Who-viewed log, Roles on StandardTable)
- Head branch: `feat/fr12-tablekit-27`; base branch: `feat/fr12-tablekit-26`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Own commits: 2
  - e0663aba89 feat(tables): Security log, Who-viewed log and Roles on the standard table (FR-12 batch 27)
  - 5ddceee3ad fix(web): import StandardTable in WarehouseLogistics

## Files
API:
- none

Web:
- `apps/web/src/pages/Roles.tsx`
- `apps/web/src/pages/SecurityLog.tsx`
- `apps/web/src/pages/WarehouseLogistics.tsx`
- `apps/web/src/pages/settings/ViewLog.tsx`

Database:
- none

Tests:
- none

Docs:
- `docs/changelog-fragments/2026-12-04-fr12-batch-27.md`

Other:
- none

## Not done
- Anything not listed in the files above. No behaviour beyond the diff is specified here.
- Open questions the PR does not settle are for the owner to add under this heading.
