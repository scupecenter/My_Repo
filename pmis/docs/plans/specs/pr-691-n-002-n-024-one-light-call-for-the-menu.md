# N-002, N-024: one light call for the menu numbers

Status (checked against main 2026-12-09): 4 of 4 points executed, 0 open.


Spec note for PR #691, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: N-002, N-024: one light call for the menu numbers
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): changed
- Strings: no change

## Files
API:
- `apps/api/src/workflow/tasks.controller.ts`
Web:
- `apps/web/src/api/msg.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
## Tests
- `apps/api/test/menu-counts.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-03-pr691-n-002-n-024-one-light-call-for-the-menu.md`
- `docs/reference/relations-map.md`


## Done (verified 2026-12-09)

| # | point | evidence |
|---|---|---|
| 1 | One light call for the two menu numbers (Approvals, My Work) in tasks.controller | apps/api/src/workflow/tasks.controller.ts menu counts route (comment N-002, N-024) |
| 2 | Web client api/msg.ts and schema.d.ts; localSignIn route list | api/msg.ts; pages/localSignIn.test.tsx |
| 3 | API test menu-counts.test.ts | apps/api/test/menu-counts.test.ts |
| 4 | Changelog fragment and relations-map line | docs/changelog-fragments/2026-12-03-pr691-n-002-n-024-one-light-call-for-the-menu.md |
