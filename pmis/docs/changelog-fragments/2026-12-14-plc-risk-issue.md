PLC risk/issue rules in #3869: a realised risk becomes an Issue with
its original link, project/PLC-version/stage/WBS context and a
deterministic idempotency key preserved (evidence, owner, due date
and current permission required; stale row version and second-issue
creation refuse), closure by verification only (separate verifier,
evidence, residual risk reassessed and still visible, still-critical
residual stays open), and gate-package verdicts (open high/critical
risk blocks its stage gate unless a reasoned, scoped, owned,
expiring exception covers it visibly; no safety or technical
acceptance exception; overdue responses escalate). AI/Ask stays
proposal + diff + draft with no write door. Pure rule slice with
unit tests; SQL doors and surfaces follow in waves in the same
carrier. No migration, no new PR.
