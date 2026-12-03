# S19: currencies (stage 1 of 3)

Migration 2775, contract 0.15.2775. Stacked on #1384 (the shared formatter `fmtMoney`).
Setting `org.currencies`: a list of currencies (code, symbol, decimals 0 to 3, active, symbol after) and a base currency. Default: LYD (base, 3 decimals), USD and EUR (2). Edited in Settings > Screens > Currencies (System Admin), with a reason, If-Match and one audit row. Every signed-in user reads it.
`fmtMoney(n, lang, currency?)` now defaults to the base currency and uses the listed decimals and symbol. Display only: nothing is converted. Before the list loads, and for a code that is not listed, the format is the one used before.
No new table, no permission key, no role. Two functions: `currencies_json()` (any signed-in user) and `admin_save_currencies()` (admin.settings edit, all regions).
Next stages (separate PRs): 2 per-amount currency on finance, warehouse and register money fields and budgets; 3 the `currency_rates` table (dated manual rates to the base currency, new table with RLS) and base totals.

## Stage 2a (migration 2800): a currency per row

A currency column can take its code from another text or list column of the same register (option `currency_field`, set in the column dialog). Per row: a listed, active code wins; else the column's fixed code; else the base currency. The validator, the stored amount and the CSV export are unchanged. No table, key or permission. Invoices and advances use it once the admin adds a Currency column and points the amount column at it. Stage 2b (budget lines and per-currency totals) and 2c (warehouse items) follow.

## Stage 2b (migration 2779): budget lines and invoices

A budget line may carry its own currency (none = the budget currency). Invoices and Financial Advances get an optional text column `currency_code` (not in the list by default); their money columns take their code from it (2a). The budget report counts each invoice in its own currency and never mixes them: a line shows its own currency, invoices of the same site or contractor in other currencies are listed under it, and the Finance hub card lists totals per currency when there is more than one. `totals` stays the lines in the budget currency. Base-currency totals across currencies wait for stage 3 (rates).

## Stage 3 (migration 2781): manual exchange rates

New table `currency_rates` (rate_date, from_code, to_code, rate, reason, created_by, created_at). Row level security on and forced, no application write policy: it is written only by the audited definer function `admin_add_currency_rate` (admin.settings edit, a reason, both codes listed, different, rate above 0, the date at most one day ahead of the UTC date (timezone slack for callers ahead of UTC; the reader never applies a rate before its date)). Rows are never changed or deleted (trigger); a correction is a new row and the newest row of a day wins. `currency_rate(from, to, date)` returns the direct rate, else the inverse, else the cross through the base, else NULL: it never invents a number. Manual rates only, no external feed. The budget report adds `base_totals`: the sum of every currency in the base currency at today's rate, or `available: false` with `rate_missing` ("rate missing") while a rate is absent. Settings > Screens > Currencies has the rate form and the latest rates.
