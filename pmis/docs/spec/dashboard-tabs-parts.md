# Dashboard tabs: PMO as the whole, CW and TE as its parts

Design only. `allowedTabs`, `teamTabs`, `resolveTab`, `tabView` and every permission are unchanged.

- PMO is a larger button with an icon square ("The whole project"), no site counts (not decided). A connector line with a dot and a "Parts of PMO" label joins it to the two part buttons (CW, TE). On a phone PMO is a full row and CW and TE sit side by side.
- When a part is open a breadcrumb shows "PMO > Civil Works" (or Telecom Equipment) and a "Back to PMO" link; the active button has a soft accent background, border, glow and a thick underline.
- A person without PMO sees only their own part(s), a breadcrumb without the parent link, no connector.
- No per-part percentage on the buttons (not decided). Settings tab styling (`btn`, `btn-accent`) is reused. The final visual polish follows the reviewer prototype v5.5.
- `pages/dashboardTabStrip.tsx`, test `dashboardTabStrip.test.tsx`; testids `dash-tab-*` kept.
- Counts on the buttons come from the real data: the same dashboard endpoint and filters, view empty for PMO (whole project), view CW or TE for the parts, so a part counts the sites with at least one applicable task of that view, inside the reader's own regions.
