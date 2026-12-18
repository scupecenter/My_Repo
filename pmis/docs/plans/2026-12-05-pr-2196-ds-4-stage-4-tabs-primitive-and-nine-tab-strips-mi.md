# Plan: DS-4 stage 4: Tabs primitive and nine tab strips migrated

Status: built and pushed as PR #2196; plan written from the diff after the fact, so it records what was done and adds no scope.
Head: `feat/ds4-stage4-tabs`; base: `feat/ds4-menus-batch`.

## Steps as built
1. 546d562c96 DS-4 stage 4: the Tabs primitive and nine tab strips moved onto it
2. 1e0d034eec i18n: drop the earlier duplicate JSON key entries (the last one already wins at runtime, no text changes)
3. d67f4b2951 fix the main merge: resolve the AlertRules, ExportSchedules and Shell hunks by hand (both sides kept)
4. e418334c14 fix(web): drop the pre-Tabs tablist duplicate; route review tab in the Tabs content line

## Scope
- API files: 0; web files: 15; database files: 0; test files: 1; docs files: 2.
- Migration: none. Contract: unchanged.

## Verification
- CI on the PR head is the check. Tests added or changed by this PR are listed in the spec note.

## Not done
- Work outside the files above.
- Merge order for stacked PRs is set by the base branch `feat/ds4-menus-batch`; this plan does not change it.
