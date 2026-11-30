# Dashboard hub tiles (FINAL-D1)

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
| Warranty and DLP | warranty and DLP periods ended plus those within the longest lead time, from the alerts strip (`expiry.radar`, FINAL-D3); shown when the register has dates to watch | warranty register |
| Finance | open advances, of all advances | finance hub |

A tile shows only when its part of the ops answer is `available` for the caller. Nothing is computed in the browser beyond a count.

## Settings
The card is in the catalogue of Settings, Screens, Dashboard (migration 1235). It shows on a tab only after an admin adds it there, so nothing changes for anyone until then.

## Not covered
Finance per order has its own tile in the stacked PR on FINAL-H1.

## Warranty and DLP seed (migration 1236)
The setting `expiry.radar` gets the entry `warranty_dlp` / `end_date` (the register migration of #973 seeds 60, 30 and 7 days; migration 1236 adds 90, 30 and 7 only when the register exists and the entry is still missing). It is editable and removable in Settings. It feeds the bell notices, the alerts strip and this tile.
