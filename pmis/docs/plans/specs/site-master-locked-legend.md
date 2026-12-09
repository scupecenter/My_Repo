# Site Master: legend for the Locked column (N-005)

Status (checked against main 2026-12-09): 2 of 2 points executed, 0 open.

Problem: the Locks column of the Site Master list shows "Locked" or "Open" with no explanation.

Delivered (web only, no migration, no contract change, no setting):
- The chip carries a tooltip (the shared `Tip`) that says what the state means and who may change it: a System Admin or a user with the delegated right to unlock, from Workflow locks on the site or in bulk from the list.
- Text comes from `locks.legend_locked` and `locks.legend_open`, EN and AR.

Connections: the same wording rule as the new-site field hint (`locks.field_hint`). No permission or lock logic is touched. Nothing is excluded.

## Done (verified 2026-12-09)

- The chip tooltip ships: Sites.tsx line 328 wraps the locks chip in the shared Tip with locks.legend_locked / locks.legend_open (both keys in en.json lines 8133-8134, AR alongside)
- siteMaster.test.tsx asserts the legend. The stale "not confirmed" status line is wrong, it looked for a component name, while the legend is inline in the column renderer
