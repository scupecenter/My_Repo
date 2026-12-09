# Plan: DS-4 stage 5: daily plan, bell, batch review and studio add on Tabs

Status: built and pushed as PR #2198; plan written from the diff after the fact, so it records what was done and adds no scope.
Head: `feat/ds4-stage5-tabs`; base: `feat/ds4-stage4-tabs`.

## Steps as built
1. c3575e7d31 DS-4 stage 5: daily plan, notification bell, batch review and studio add use Tabs
2. 969ccb586d i18n: drop the earlier duplicate JSON key entries (the last one already wins at runtime, no text changes)
3. fc3e3f3743 fix: repair union-merge parse errors (AlertRules, DataHubSettings, ExportSchedules, PageHeader): 3-way re-merge, both sides kept
4. 458dececd6 fix: drop duplicate imports
5. e2bec50fea fix(web): drop the pre-Tabs tablist duplicate; route review tab in the Tabs content line

## Scope
- API files: 0; web files: 11; database files: 0; test files: 0; docs files: 2.
- Migration: none. Contract: unchanged.

## Verification
- CI on the PR head is the check. Tests added or changed by this PR are listed in the spec note.

## Not done
- Work outside the files above.
- Merge order for stacked PRs is set by the base branch `feat/ds4-stage4-tabs`; this plan does not change it.
