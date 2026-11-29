# Table batch 4 (TA-1), no migration

Moves plain tables onto StandardTable, keeping existing test ids.

Done in this batch: Security log, Announcement results, Reconciliation (runs, diffs), Templates (catalogue with a group column, batches), Workload (workload, time report, state durations). 9 earlier plus 9 here: 18 of about 94.

Left for later batches: mail delivery, audit log, run outcome, contractor tabs, manual items (needs rowExpand), the rest of the raw tables.

Server search on the Security log goes through the table query box (`seclog-q`). Table test id there is `seclog-tbl` to avoid the export button id.
