# Plan: R3-9R: copy task entries to another site per task type and instance number (on 1779)

Status: built and pushed as PR #2337; plan written from the diff after the fact, so it records what was done and adds no scope.
Head: `build/r3-9r-task-copy-instances`; base: `build/r3-9r-repeatable-tasks`.

## Steps as built
1. f4f27390bc R3-9R: copy task entries per task type and instance number, on the 1779 re-land
2. e27764c40e HANDOVER row for #2337
3. 090d0f0b3d Migration 1779 repeatable_tasks: same bytes as the first PR that carries it; db/sql mirror identical
4. 596c862271 1779: drop the three patches of the renamed site360_* functions (0158 renamed them; site_master_col_values keeps its patch, the two date/name helpers hold no task lookup)

## Scope
- API files: 1; web files: 5; database files: 1; test files: 2; docs files: 3.
- Migration: yes, see the spec note. Contract: unchanged.

## Verification
- CI on the PR head is the check. Tests added or changed by this PR are listed in the spec note.

## Not done
- Work outside the files above.
- Merge order for stacked PRs is set by the base branch `build/r3-9r-repeatable-tasks`; this plan does not change it.
