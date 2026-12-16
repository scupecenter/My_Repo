# Plan note for PR #1986: N-140 "Ask" stage C: the anomaly digest over the alert-rules results (migration 3230)

Extracted from the diff against `n140-ask-stage-b`. It adds no scope. Spec note: `specs/pr-1986-n-140-ask-stage-c-the-anomaly-digest-ove.md`.

## Steps
1. Review the changed code listed in the spec note (8 runtime file(s), 3 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`n140-ask-stage-b`).

## Rollback
Revert the PR. The migration 3230_ask_stage_c.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
