# Plan note for PR #1981: N-140 "Ask" stage B: the local model tier over the governed semantic layer (migration 3220)

Extracted from the diff against `n140-ask-stage-a`. It adds no scope. Spec note: `specs/pr-1981-n-140-ask-stage-b-the-local-model-tier-o.md`.

## Steps
1. Review the changed code listed in the spec note (7 runtime file(s), 3 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`n140-ask-stage-a`).

## Rollback
Revert the PR. No migration is involved.

## Status
Draft PR. This note does not merge anything.
