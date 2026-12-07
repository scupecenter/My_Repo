# test(dashboard-perf): diagnostic of the export time (no behaviour change)

Status: DIAGNOSTIC, draft. Product: Telecom Site Delivery Workspace.

Why: GET /dashboard/export on 1000 synthetic sites stays over its 2000 ms budget on several heads (2134 to 2323 ms), with a tight spread and after the allowed rounds. The export makes three dash_overview calculations (the view on screen, CW and TE) and then builds the workbook. This PR only measures where the time goes.

What it adds
- One extra test in `test/dashboard-perf.test.ts`. It has no assertion and no budget, and every step is wrapped so a failure only logs.
- It logs: the time of GET /dashboard, with view CW and with view TE; the export as csv (one calculation) and as xlsx; dash_overview once, three in a row, and three at once on three connections; the self time of the PL/pgSQL functions behind one call (pg_stat_user_functions); and the plans of the statements inside dash_overview over 40 ms (auto_explain with analyze and buffers, sent as notices).

Not changed
- The 2000 ms budget, the assertions, the number of rounds, production code, migrations, grants, CI configuration.

Rollout
- Applies to: the dashboard-perf CI step only (it runs on its own after the suite). Does not apply to production, the web app or any setting.
- The test is removed (or kept as a logging-only test) after the cause is fixed in its own PR.
