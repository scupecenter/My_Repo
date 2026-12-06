# Plan: DS-4 stage 3: user menu, quick-create menu and register split New on Menu

Status: built and pushed as PR #2201; plan written from the diff after the fact, so it records what was done and adds no scope.
Head: `feat/ds4-stage3-menus-rest`; base: `feat/ds4-menus-batch`.

## Steps as built
1. 8fbd6f2070 DS-4 stage 3 menus: user menu, quick-create menu and the register split New button use Menu
2. a5d82499ee i18n: drop the earlier duplicate JSON key entries (the last one already wins at runtime, no text changes)
3. abd724345f fix the main merge: resolve the AlertRules, ExportSchedules and Shell hunks by hand (both sides kept)
4. 56a2b604bd fix(web): dedupe PageHeader imports, add missing TemplateExportMenu imports, optional Menu label on text lines

## Scope
- API files: 0; web files: 9; database files: 0; test files: 1; docs files: 2.
- Migration: none. Contract: unchanged.

## Verification
- CI on the PR head is the check. Tests added or changed by this PR are listed in the spec note.

## Not done
- Work outside the files above.
- Merge order for stacked PRs is set by the base branch `feat/ds4-menus-batch`; this plan does not change it.
