# Plan: feat(locks): LNK-39 lock kinds are a catalogue (migration 4036)

Status: built and pushed as PR #2532; plan written from the diff after the fact, so it records what was done and adds no scope.
Head: `feat/lnk39-lock-kinds-restack`; base: `main`.

## Steps as built
1. 6e4224c9c8 feat(locks): LNK-39 lock kinds catalogue, register_record and site kinds (migration 4036)
2. 596251d262 feat(locks): Settings list of lock kinds and the interactive-writer refusal test
3. 9df06bb017 test(locks): the refusal test acts through the signed context (beginAs); spec: locked record freezes its approval path
4. 4d50b56f93 fix: missing comma before section_data_locks in en.json/ar.json (both files parse again)
5. 4eef2318ee fix(settings): merge duplicate data tab row, keep locks with the full section list

## Scope
- API files: 3; web files: 9; database files: 1; test files: 3; docs files: 3.
- Migration: yes, see the spec note. Contract: changed.

## Verification
- CI on the PR head is the check. Tests added or changed by this PR are listed in the spec note.

## Not done
- Work outside the files above.
- Merge order for stacked PRs is set by the base branch `main`; this plan does not change it.
