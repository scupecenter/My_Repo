# Dashboard: comparison of regions and contractors (item 10)

Status: built (card `ops_compare`, contract 0.15.207, migration 0810, mirror `db/sql/810_dash_ops_compare.sql`). Product: Telecom Site Delivery Workspace. Non-AI, additive.

## What it does
- Card `ops_compare` on the dashboard: regions ranked by progress with the late tasks of each (best and needs-attention marks, taken from the regions already on the page), and contractors and suppliers side by side (level, delay, and the figures of the contractor scorecard). No second computation: the card reads the sections the dashboard already loads.
- Quick dropdowns for phase, delivery batch, site type and tower owner. They write the same filter tree (`adv`) as the "+ Filter" menu, so the chips match.
- The card is registered in Dashboard Settings (catalogue restated additively by the migration), so it can be hidden, ordered or shown per tab like every other card.

## Permissions
Same as the sections it shows: the regions list needs the dashboard view, the contractor side needs the contractors view; a side the caller may not read is left out. No new permission, nothing public.

## Reuse
`dashboard_settings_catalogue()` (patched additively, not replaced), the ops sections of `dashboard-ops.service.ts`, `compareContractors` in `dashboard-ops.rules.ts`, the unified dashboard filter.

## Tests
`dashboard-ops.rules.test.ts` (compare rules), `pages/dashboardCompare.test.tsx` (card, quick filters, Settings registration).
