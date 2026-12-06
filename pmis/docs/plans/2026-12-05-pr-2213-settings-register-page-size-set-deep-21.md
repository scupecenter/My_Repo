# Plan: Settings: register page size (SET-DEEP-21)

Status: built and pushed as PR #2213; plan written from the diff after the fact, so it records what was done and adds no scope.
Head: `feat/settings-register-page-size`; base: `main`.

## Steps as built
1. c801c93920 SET-DEEP-21 (4070): register page size setting - migration pair, doors, API
2. eb7eb2d1d0 SET-DEEP-21 (4070): contract and generated schema for register page size
3. c632397a5a feat(settings): register page size — Registers > Columns card, hook wiring, mocks, tests, changelog (SET-DEEP-21)
4. 104822b699 feat(settings): register page size card, wiring of the three register-row fetches, tests (SET-DEEP-21)
5. b420a0e622 fix(settings): align register page size card and mock with the 10-200 range of migration 4070 (SET-DEEP-21)
6. e993a977b3 docs(handover): log register page size (RULE-63)
7. 0070d51fef chore(contract): bump claim 0.15.4070->0.15.5083 (3L) (contract number collision, F5)

## Scope
- API files: 4; web files: 10; database files: 1; test files: 1; docs files: 3.
- Migration: yes, see the spec note. Contract: changed.

## Verification
- CI on the PR head is the check. Tests added or changed by this PR are listed in the spec note.

## Not done
- Work outside the files above.
- Merge order for stacked PRs is set by the base branch `main`; this plan does not change it.
