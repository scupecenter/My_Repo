# Dashboard tabs: PMO as the whole, CW and TE as its parts

Design only. `allowedTabs`, `teamTabs`, `resolveTab`, `tabView` and every permission are unchanged.

- PMO is a larger button on its own row, labelled "Whole project". A connector line joins it to the two part buttons (CW, TE). On a phone PMO is a full row and CW and TE sit side by side.
- When a part is open a breadcrumb shows "PMO > Civil Works" (or Installation) and a "Back to whole project" link.
- A person without PMO sees only their own part(s), a breadcrumb without the parent link, no connector.
- No per-part percentage on the buttons (not decided). Settings tab styling (`btn`, `btn-accent`) is reused. The final visual polish waits for the reviewer's reference render.
- `pages/dashboardTabStrip.tsx`, test `dashboardTabStrip.test.tsx`; testids `dash-tab-*` kept.
