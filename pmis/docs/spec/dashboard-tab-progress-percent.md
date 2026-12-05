# Dashboard: progress percent on the PMO, CW and TE tab buttons (DB-O)

Each of the three tab buttons shows the weighted progress of its part next to its site count. PMO is the whole project, CW and TE are the parts. Stacked on #1046 (`feat/dash-tabs-parts`); retarget to main after #1046 merges.

- The percent reads the Project Status figure (`headline.project_status.progress_pct`) of the same three dashboard requests #1046 already sends for the counts, so it follows the same filters and the reader's own regions. A part with no figure shows no percent.
- `DashTabStrip` takes an optional `pcts` prop and shows `NN.N%` with a Progress label in each button that has one (EN/AR key `dash.tabs.progress`, small CSS rule `.scp`). Dashboard.tsx builds the percentages from the three tab requests already made.
- Role scoping is the existing one: a person only sees the tabs `allowedTabs` gives them and the API limits regions. No permission, role or route change. Display only, from data the reader may already read.
- Excluded: tab activity filters and weights per tab (DB-2, separate row), card changes, any new setting or API field.
- Tests: `dashboardTabStrip.test.tsx` (the strip shows a percent only for a part that has one).
- Open: no new Settings switch for the percent (it is a display of an existing figure). The CW and TE counts overlap (a site can be in both); the percent is per part, so CW and TE do not add up to PMO.
