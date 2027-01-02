# Plan note for PR #1629: SC-1 web: cancel-impact panel and same-Site-ID restore warning (components)

Extracted from the diff against `feat/site-cancel-flow`. It adds no scope. Spec note: `specs/pr-1629-sc-1-web-cancel-impact-panel-and-same-si.md`.

## Steps
1. Review the changed code listed in the spec note (7 runtime file(s), 5 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/site-cancel-flow`).

## Rollback
Revert the PR. No migration is involved.

## Status
Draft PR. This note does not merge anything.
