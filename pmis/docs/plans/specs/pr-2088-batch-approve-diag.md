# PR 2088: batch approve diagnostic (carry of #541)

Status: built. Test only; no migration, no contract change, no permission change.

## Problem
When the `site-batch-async` test fails after "approve all", the log does not show which rows the approve-all call left behind, so the failure cannot be told apart from a timing problem.

## Change
The test prints the rows that approve-all left (id and state) before it asserts. Assertions are unchanged. No production code, mock or handler changed.

## Not done
No behaviour fix. This only adds the evidence needed to find the cause if the test fails again.
