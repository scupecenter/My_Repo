# Plan: R3-9R: copy to another site per task type and instance number (re-land of #1175, on #1800)

Status: built and pushed as PR #2183; plan written from the diff after the fact, so it records what was done and adds no scope.
Head: `build/r3-9r-copy-instances`; base: `build/r3-9r-repeatable-tasks`.

## Steps as built
1. 90aaffc737 feat(web): copy task entries to another site (dates and entry values, dry run, per-site results)
2. 39d74b53d2 Changelog fragment (Arabic)
3. b01c857169 Changelog fragment: fuller text from the code
4. 85121ea9aa docs: as-built spec (written from the code)
5. f917a02b33 docs: customer walkthrough for copy to sites and repeatable tasks
6. 45b428fbf2 feat(web): copy to another site works per task type and instance number
7. fb2cd2a5f1 Changelog fragment (Arabic)
8. 9a817694be Changelog fragment: fuller text from the code
9. dee6dadacf docs: as-built spec (written from the code)
10. 9a61247154 R3-9R: HANDOVER line, migration number 1779 in the copy comment and spec
11. 18aa0f859d migration 1779: align with the canonical file pair of #1800 (plan_freeze_report, site360 patches, migration 1779 messages)
12. a34777b622 migration 1779: add the Mirror line to both files of the pair

## Scope
- API files: 1; web files: 5; database files: 1; test files: 2; docs files: 6.
- Migration: yes, see the spec note. Contract: unchanged.

## Verification
- CI on the PR head is the check. Tests added or changed by this PR are listed in the spec note.

## Not done
- Work outside the files above.
- Merge order for stacked PRs is set by the base branch `build/r3-9r-repeatable-tasks`; this plan does not change it.
