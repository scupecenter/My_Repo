# Plan: R3-9R: copy to another site per task type and instance number (re-land of #1175, on #1800) [restack of #2183]

Status: built and pushed as PR #2504; plan written from the diff after the fact, so it records what was done and adds no scope.
Head: `restack/2183-r3-9r-copy-instances`; base: `build/r3-9r-repeatable-tasks`.

## Steps as built
1. 0674947b10 feat(web): copy task entries to another site (dates and entry values, dry run, per-site results)
2. 57391e58d3 Changelog fragment (Arabic)
3. 958ce608c3 Changelog fragment: fuller text from the code
4. ce98dce022 docs: as-built spec (written from the code)
5. 44687fa3ee docs: customer walkthrough for copy to sites and repeatable tasks
6. 443acd5272 feat(web): copy to another site works per task type and instance number
7. 4fa56349e1 Changelog fragment (Arabic)
8. 388256e55a Changelog fragment: fuller text from the code
9. 40a2c730d5 docs: as-built spec (written from the code)
10. b12a70bd59 R3-9R: HANDOVER line, migration number 1779 in the copy comment and spec
11. bb137348e5 migration 1779: add the Mirror line to both files of the pair
12. 2db65de6e9 1779: drop the three patches of the renamed site360_* functions (0158 renamed them; site_master_col_values keeps its patch, the two date/name helpers hold no task lookup)
13. d545d08b0c web: real-API coverage list in localSignIn.test gains the repeatable-task routes (source order)

## Scope
- API files: 1; web files: 5; database files: 1; test files: 3; docs files: 6.
- Migration: yes, see the spec note. Contract: unchanged.

## Verification
- CI on the PR head is the check. Tests added or changed by this PR are listed in the spec note.

## Not done
- Work outside the files above.
- Merge order for stacked PRs is set by the base branch `build/r3-9r-repeatable-tasks`; this plan does not change it.
