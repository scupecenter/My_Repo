# Site Master: legend for the Locked column (N-005)

Status (checked against main 2026-12-04): not determined. This file names no identifier or path that can be checked in code; read it as a record of the decision or analysis.

Problem: the Locks column of the Site Master list shows "Locked" or "Open" with no explanation.

Delivered (web only, no migration, no contract change, no setting):
- The chip carries a tooltip (the shared `Tip`) that says what the state means and who may change it: a System Admin or a user with the delegated right to unlock, from Workflow locks on the site or in bulk from the list.
- Text comes from `locks.legend_locked` and `locks.legend_open`, EN and AR.

Connections: the same wording rule as the new-site field hint (`locks.field_hint`). No permission or lock logic is touched. Nothing is excluded.
