# Plan: Restack of #1965: conflict-free (base main merged in)

Status: built and pushed as PR #2542; plan written from the diff after the fact, so it records what was done and adds no scope.
Head: `restack/1965`; base: `main`.

## Steps as built
1. 7153822d8a feat: in-system support tickets (migration 3400, module off by default)
2. 8936df8bf2 test: add the new routes to the hybrid-mode list in localSignIn
3. 46d2342fe7 fix: import path of the problems helper in the support tickets service
4. a97e02d6ac Mirror: prisma migration directory 3400_support_tickets matches the db/sql file number
5. 656f12596b Docs: migration number matches the mirror directory
6. e3c3a2e712 HANDOVER: migration number matches the mirror

## Scope
- API files: 5; web files: 16; database files: 1; test files: 4; docs files: 3.
- Migration: yes, see the spec note. Contract: changed.

## Verification
- CI on the PR head is the check. Tests added or changed by this PR are listed in the spec note.

## Not done
- Work outside the files above.
- Merge order for stacked PRs is set by the base branch `main`; this plan does not change it.
