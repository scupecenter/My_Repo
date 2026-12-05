# Plan: restack: lazy route splitting N-020 (was #1999)

Status: built and pushed as PR #2610; plan written from the diff after the fact, so it records what was done and adds no scope.
Head: `restack/lazy-route-splitting`; base: `main`.

## Steps as built
1. 96f878b4f4 Lazy route splitting: each page its own chunk (N-020)
2. bb00361fa9 fix: drop the dead lazy CompanyRecords import (main removed that route)
3. 51ba65717a docs(n020): HANDOVER row for lazy route splitting
4. 8aa07b5437 test(web): N-020 route splitting guard (lazy targets exist, boot screens stay eager, Routes under Suspense)
5. 9f2838c677 test(web): allow the lazy My Work chunk past the 1s findBy default (N-020)
6. 203a85ffdc test(web): lazy route chunks: asyncUtilTimeout 5 s, and the Archive count waits for its data

## Scope
- API files: 0; web files: 1; database files: 0; test files: 4; docs files: 3.
- Migration: none. Contract: unchanged.

## Verification
- CI on the PR head is the check. Tests added or changed by this PR are listed in the spec note.

## Not done
- Work outside the files above.
- Merge order for stacked PRs is set by the base branch `main`; this plan does not change it.
