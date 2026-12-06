# Plan note for PR #1249: task_overdue task_code filter and site/date placeholders (FR-10)

Reworked 2026-12-06. The canonical `task_overdue` kind is defined once by migration 8202 in PR #3412 (GAP2-02). The duplicate definition that this PR originally carried (migration 1158, due-date based) is removed and does not land. This PR is stacked on #3412 and carries only its unique parts as an enhancement: migration 8203 (optional `task_code` filter, `{{site}}` and `{{date}}` placeholders), the Settings task-code field, tests and docs. Spec note: `specs/pr-1249-feat-automation-task-overdue-alert-rule-.md`.

## Steps
1. Merge #3412 first (canonical kind, migration 8202).
2. Review the enhancement diff of this PR against the then-current `main` (it shrinks to the 8203 layer once #3412 is on `main`).
3. Run the typecheck and the tests named in the spec note in CI.
4. Check connections: migration 8203 after 8202 and refusing to run before it; en and ar keys paired; docs updated in the same PR.

## Rollback
Revert the PR. Migration 8203 is forward-only; a follow-up migration is needed to undo the params/run patch. Rules that already use `task_code` would then fail params validation on save.

## Status
Ready, stacked on #3412. This note does not merge anything.
