# PR 2088: batch approve diagnostic (carry of #541)

Status: built. Test only; no migration, no contract change, no permission change, no production code.

## Problem
When the `site-batch-async` test fails after "approve all", the log does not show which rows the approve-all call left behind, so a real failure cannot be told apart from a timing problem.

## Change
The test prints the rows that approve-all left (id and state) before it asserts. The assertions are unchanged. No handler, mock or service changed.

## Decisions
- Print before the assertion, so the evidence is in the log of the failing run itself and not only of a rerun.
- Keep the output to id and state; nothing else is needed to tell "not approved" from "approved late".

## Not done
No behaviour fix. This only adds the evidence needed to find the cause if the test fails again.

## Tests
`apps/api/test/site-batch-async.test.ts` is the only file changed. It must stay green with the same assertions.
