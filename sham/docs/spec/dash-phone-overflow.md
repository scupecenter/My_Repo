# Dashboard on a phone: no sideways scroll

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `sham/HANDOVER.md` for current behavior.

The risk matrix block of the dashboard (`dash-f13`) was a grid with no column template, so its single column grew to the widest content and the page scrolled sideways by 39px on a 390px phone. The block now has one flexible column, the card may shrink, and the matrix table scrolls inside its own card if it is still too wide. Web only. No data, permission or setting change. Covered by the existing e2e test "main dashboard on a phone".
