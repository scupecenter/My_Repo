# PR 2088 plan: batch approve diagnostic

Spec: docs/plans/specs/pr-2088-batch-approve-diag.md

1. Print the rows left after approve-all in `site-batch-async` (test only).
2. CI is the check; the test must stay green with the same assertions.
3. If it fails, read the printed rows to see which rows stayed unapproved, then open a separate fix PR with the cause.

Rollback: revert the commit; nothing else depends on it.
