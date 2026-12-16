# Register currency rules wired (G-C4) — records review 2026-12-05

Migration 4203, mirror `db/sql/4203_register_currency.sql`, plus API code.

`currency` was seeded (`invoices`, `184:35`; `financial_advances`, `075:71`) and offered as editable in Settings (`register_rule_catalogue()`, `429:24`, `642:19-23`), but nothing read it — the finance API hardcoded `'LYD'` (`finance-hub.service.ts` outstanding/advances, `finance-controls.service.ts` controls), so Settings promised what the code ignored.

Both services now read `register_definitions.rules ->> 'currency'` through a `registerCurrency()` helper (financial_advances tiles read the `financial_advances` key; the invoice-centred controls screen reads the `invoices` key), falling back to `'LYD'` when the key is absent. The seeded default is LYD, so nothing changes until an admin sets a different currency in Settings. The migration re-asserts the seed where absent and audit-logs the wiring. (`finance.budgets` has its own live currency field, read at `finance-budget.service.ts:67` — untouched.)
