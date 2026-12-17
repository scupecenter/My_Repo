# PR 2088: batch approve diagnostic (carry of #541)

Status: already on main in a fuller form. The `site-batch-async` test on main polls the approve-all run and, when it does not end approved with every row approved, throws with the shared `dumpBatchDiagnostics` helper's dump (unapproved rows, failed runs, system log), the run duration and the attempt count. Restacked on main in wave12 prep: this carrier now carries only this note, the plan note, the changelog fragment and the HANDOVER row recording that; the stale test copy was dropped with proof, as was the pull-request-template path fix that is already on main.

Test only in origin; no migration, no contract change, no permission change, no production code.
