# Plan: E3 rollout A: data-driven selects to ChooserSelect, general settings screens [restack of #2127]

Status: built and pushed as PR #2503; plan written from the diff after the fact, so it records what was done and adds no scope.
Head: `restack/2127-select-chooser-rollout-a`; base: `feat/select-chooser-settings-1-r`.

## Steps as built
1. cacbce9d4f feat(web): rollout A - Chooser gains disabled; alert-rule data selects become ChooserSelect
2. 40b8e3fecb feat(web): rollout A - derive rules and GECOL order-warning selects become ChooserSelect
3. 21d1db4811 feat(web): rollout A - goals, home-screen and issue-map data selects become ChooserSelect
4. 5a7e0f05fd feat(web): rollout A - list binding and parent-list selects become ChooserSelect
5. 34fca8c569 feat(web): rollout A - pm schedules, matrix coverage/simulate and measure-rule plan selects become ChooserSelect
6. 4b51804217 docs(spec): rollout slice 2 record for the general settings screens
7. 7814a74ec6 docs: Arabic changelog fragment
8. 84beeaae9c docs: HANDOVER row (PR #2127)
9. b07a4c6fd5 fix(web): remove the duplicate Select import in Comments.tsx
10. 86ecaf06a3 fix(select-chooser): remove duplicate Select imports left by the restack (14 files)
11. 9a0c4c6410 fix(web): import ChooserSelect in GoalsSettings, IssueTaskMap, MeasureRuleEditor (type-only)

## Scope
- API files: 0; web files: 28; database files: 0; test files: 4; docs files: 3.
- Migration: none. Contract: unchanged.

## Verification
- CI on the PR head is the check. Tests added or changed by this PR are listed in the spec note.

## Not done
- Work outside the files above.
- Merge order for stacked PRs is set by the base branch `feat/select-chooser-settings-1-r`; this plan does not change it.
