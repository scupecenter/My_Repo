# Dashboard card width and sections (DB-R) and the no-access line (DB-N)

Status (checked against main 2026-12-04): built, code found: `apps/web/src/pages/dashboardNoAccess.tsx`, `db/sql/1290_dash_card_widths.sql`.

Display only. No grant, role, permission, visibility or audit change; the data of every card is still filtered by the caller's own rights.

## Width (DB-R, migration 1290, contract 0.15.1290)
- Builds on the per-user layout of 0717 (order, hidden, version, Reset, templates). Show/hide, up/down arrows, Reset and the default for everyone (Settings > Dashboard) already existed and are reused, not rebuilt.
- New: `dash_user_layouts.half` (cards shown at half width, default none = all full width), returned by `GET /me/dashboard-layout`, saved by `PUT /me/dashboard-layout/{tab}` (`half` optional). Card codes are checked against the same catalogue; a card listed twice answers 422.
- Dashboard: a tab with no half-width card renders exactly as before. With at least one, the cards sit in a two-column grid from the medium breakpoint; a full-width card spans both columns; on a phone every card is one column.
- "On my dashboard" panel: a width toggle per card (Half / Full) with a hover hint, and left/right arrows on a half-width card (earlier / later in the order, mirrored in Arabic).
- Sections: `dash_user_layouts.sections` ({card code: heading}, at most 20, 1 to 60 characters) shows a heading above that card, spanning both columns; one text field per card in the panel (empty = none).
- Reset removes the whole row, so widths and headings reset with the order. Templates keep order and hidden only; applying one leaves widths at full and headings empty.

## No access line (DB-N)
- One shared line "No access to this." (EN and AR) replaces the per-card "unavailable" sentences on the cards the server marks `available: false` for a missing view right: procurement, materials, permits, quality, approvals, changes, meeting actions, invoices, warehouse, stale items, scorecard, readiness parts, risk, data quality, decisions, site health. The old specific sentence stays as the hover hint.
- The restricted finance card stays hidden by default. When the caller's saved layout (own or global) lists it and the server withholds it, it shows the card frame with the same line.
- The phase scope card (project status by phase) uses the same line when the server marks the scope `available: false`; an empty scope keeps its own data line.
- Links and tab buttons that are already disabled or hidden when the part is unavailable are unchanged.
