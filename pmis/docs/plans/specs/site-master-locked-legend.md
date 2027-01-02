# Site Master: legend for the Locked column (N-005)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../../archive/status-snapshots-2026-12-18.md); read the code and `pmis/HANDOVER.md` for current behavior.

Problem: the Locks column of the Site Master list shows "Locked" or "Open" with no explanation.

Delivered (web only, no migration, no contract change, no setting):
- The chip carries a tooltip (the shared `Tip`) that says what the state means and who may change it: a System Admin or a user with the delegated right to unlock, from Workflow locks on the site or in bulk from the list.
- Text comes from `locks.legend_locked` and `locks.legend_open`, EN and AR.

Connections: the same wording rule as the new-site field hint (`locks.field_hint`). No permission or lock logic is touched. Nothing is excluded.
