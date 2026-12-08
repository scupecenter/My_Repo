# Dashboard on a phone: no sideways scroll

Status (checked against main 2026-12-04): partly confirmed: the `dash-f13` hook it names is in `apps/web/src/pages/Dashboard.tsx`. The layout result was not checked.

The risk matrix block of the dashboard (`dash-f13`) was a grid with no column template, so its single column grew to the widest content and the page scrolled sideways by 39px on a 390px phone. The block now has one flexible column, the card may shrink, and the matrix table scrolls inside its own card if it is still too wide. Web only. No data, permission or setting change. Covered by the existing e2e test "main dashboard on a phone".
