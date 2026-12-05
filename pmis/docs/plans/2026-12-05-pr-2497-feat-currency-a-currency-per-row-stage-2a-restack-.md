# Plan: feat(currency): a currency per row (stage 2a) [restack of #2035]

Status: built and pushed as PR #2497; plan written from the diff after the fact, so it records what was done and adds no scope.
Head: `restack/2035-s19a-row-currency`; base: `settings-ui/s19-currencies`.

## Steps as built
1. 9a7090a8b5 feat(currency): a currency per row on currency columns (migration 2777)
2. 2ad101c983 docs(s19): HANDOVER row for stage 2a (2777)
3. 10bacc5894 fix(registers): renumber migration 2777 to 2800 (2777 also used by import_chunk_failures)
4. ae7f421bc8 docs: drop the stale 2777 currency lines (the 2800 lines stay)
5. 8b0332141a fix app.module.ts: repair the union-merge splices inherited from the base (currencies wiring kept, file parses clean)
6. e226b243e2 fix(currencies): keep position in base-rename setDraft; drop dead NoAccess import in FinanceHub
7. e52f5a4595 Fix the localSignIn route list after main-in (system-values routes kept)

## Scope
- API files: 5; web files: 10; database files: 2; test files: 2; docs files: 3.
- Migration: yes, see the spec note. Contract: changed.

## Verification
- CI on the PR head is the check. Tests added or changed by this PR are listed in the spec note.

## Not done
- Work outside the files above.
- Merge order for stacked PRs is set by the base branch `settings-ui/s19-currencies`; this plan does not change it.
