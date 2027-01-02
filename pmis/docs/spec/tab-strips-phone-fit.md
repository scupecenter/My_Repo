# Tab strips scroll inside their own row on a phone

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `pmis/HANDOVER.md` for current behavior.

Layout only, no behavior change. The Site Master section tabs (Tasks, Master, Documents, Snags, Scope, Activity, Stages, Linked, Warehouse) were one non-wrapping row, so at 390 px they pushed the whole page 206 px wider (234 px in RTL) and the last tabs were off the screen. The strip now scrolls sideways inside its own row (`overflow-x-auto`); each tab keeps its width and does not wrap (`shrink-0`, `whitespace-nowrap`). Tab buttons stay focusable, so the scrolling row is keyboard reachable.

Applied to every non-wrapping tab strip of the same kind: Site sections, Templates, Warehouse, Template mapping, Register columns (Settings). Tab strips that already wrap (`flex-wrap`) are unchanged. Not changed, with reason: Dashboard view tabs, Daily Plan, Approvals and the bell panel tabs are not in the gate screens and have not been measured at 390 px; they are listed for a follow-up check.

Checked by the screen gate: Site Master and its tabs no longer scroll sideways or reach past the edge at 390 px; those entries are removed from its known-findings list.
