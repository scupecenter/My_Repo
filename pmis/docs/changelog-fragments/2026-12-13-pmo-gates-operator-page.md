# 2026-12-13 — PMO gates operator page
**Added**
- `/pmo/gates` working screen over the existing stage-gate API: gate state for one project
  or site, a Go/Hold/Recycle/Kill decision with evidence items and a reason, who may decide
  under the live PMO type, and the append-only decision log oldest first. No new endpoint,
  store or permission: decision rights, quorum and audit stay in the existing SQL doors.
