# fix(dashboard): keyboard access to the scrollable stock table (BRN-08)

Spec note for PR #2643, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: fix(dashboard): keyboard access to the scrollable stock table (BRN-08)
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: no change

## Files
API:
Web:
## Tests
## Docs
- `docs/changelog-fragments/2026-12-04-stock-table-keyboard.md`

## Wave-5 audit note (2026-12-16)
The fix itself is already on main: `apps/web/src/pages/dashboardStock.tsx` renders the scrollable stock table inside a `tabIndex={0}` `role="region"` container with an aria-label. This carrier lands the changelog fragment and this spec note only.
