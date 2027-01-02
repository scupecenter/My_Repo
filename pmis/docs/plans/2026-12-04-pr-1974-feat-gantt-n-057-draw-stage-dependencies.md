# Plan note for PR #1974: feat(gantt): N-057 draw stage dependencies via Change Control (2740, draft)

Extracted from the diff against `gantt/n057-stage-editing`. It adds no scope. Spec note: `specs/pr-1974-feat-gantt-n-057-draw-stage-dependencies.md`.

## Steps
1. Review the changed code listed in the spec note (12 runtime file(s), 4 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`gantt/n057-stage-editing`).

## Rollback
Revert the PR. The migration 202701021606_gantt_stage_links.sql, app_grants.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
