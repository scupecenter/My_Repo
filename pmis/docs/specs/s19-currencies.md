# S19: currencies (stage 1 of 3)

Migration 2775, contract 0.15.2775. Stacked on #1384 (the shared formatter `fmtMoney`).
Setting `org.currencies`: a list of currencies (code, symbol, decimals 0 to 3, active, symbol after) and a base currency. Default: LYD (base, 3 decimals), USD and EUR (2). Edited in Settings > Screens > Currencies (System Admin), with a reason, If-Match and one audit row. Every signed-in user reads it.
`fmtMoney(n, lang, currency?)` now defaults to the base currency and uses the listed decimals and symbol. Display only: nothing is converted. Before the list loads, and for a code that is not listed, the format is the one used before.
No new table, no permission key, no role. Two functions: `currencies_json()` (any signed-in user) and `admin_save_currencies()` (admin.settings edit, all regions).
Next stages (separate PRs): 2 per-amount currency on finance, warehouse and register money fields and budgets; 3 the `currency_rates` table (dated manual rates to the base currency, new table with RLS) and base totals.

## Stage 2c (migration 2782): warehouse item cost

The warehouse item master had no money column. It now has an optional `unit_cost` (0 to 1e12) and `cost_currency` (an active currency of the list; empty = the base currency). The item writer (admin_save_warehouse_item) and wh_item_json carry them, so the cost is audited, in the history and restorable. The item form has the two fields, the list has a Unit cost column (the shared money formatter), and the column locks list it. Nothing is converted and no stock value is computed.
