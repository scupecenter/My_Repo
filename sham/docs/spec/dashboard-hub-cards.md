# Dashboard hub tiles (FINAL-D1)

Status (checked against main 2026-12-04): built, code found: `apps/web/src/pages/dashboardHubCards.test.tsx`, `apps/web/src/pages/dashboardHubCards.tsx`.

One dashboard card, `hub_cards`, with a tile per hub. No new endpoint and no new query: it reads `GET /dashboard/ops`.

## Tiles
| Tile | Number | Opens |
|---|---|---|
| Open work | approvals waiting | inbox |
| Stock | warehouse documents waiting | warehouse |
| NCRs open | open NCRs, open snags as the second line | quality register |
| Test pass rate | first time acceptance | quality register |
| Safety | stop work orders in force, expired permits as the second line | permits register |
| Contractors | contractors with a snag past its target date, of those compared | company ranking |
| Finance | open advances, of all advances | finance hub |

A tile shows only when its part of the ops answer is `available` for the caller. Nothing is computed in the browser beyond a count.

## Settings
The card is in the catalogue of Settings, Screens, Dashboard (migration 1235). It shows on a tab only after an admin adds it there, so nothing changes for anyone until then.

## Not covered
Finance per order (FINAL-H1 draws it in the finance hub), and warranty and DLP: no register exists on main yet. That tile is added with the register that ships it.
