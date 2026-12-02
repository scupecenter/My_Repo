# Warehouse currency, migration 3823, contract 0.15.3823

Scope: Warehouse only. Companion of the valuation (1497): the valuation adds unit costs and stock values; the currency names the currency those amounts are in.

## The setting
- Setting `warehouse.currency` = `{"code": "LYD"}`. Default LYD. Guarded like 1497 (insert, update and delete triggers on the guarded key), changed only by `admin_set_wh_currency` (System Admin, a reason of at least 3 characters, If-Match, audited as `wh_currency_update`). Read by `wh_currency_state`. Only these two functions are granted to `pmis_app`; `wh_currency` is internal.
- The code is three upper-case letters (ISO 4217 shape, `^[A-Z]{3}$`). A malformed code is refused (422, `invalid` on `/code`). Setting the code already in force is refused (409 `invalid_transition`).
- Labels only: no amount is converted, re-stored or rounded. Every stored unit cost and stock value keeps its number and takes the new label, in the whole history. A change of the currency while costed stock exists is a relabelling decision the System Admin makes; the audit row records it.

## Where it shows
- `GET /settings/warehouse-currency` (any signed-in user) and `PUT` (System Admin) — the settings door. Settings > Registers > Warehouse currency: a select of the common codes (any well-formed saved code stays selectable) with the usual reason dialog.
- `GET /warehouse/valuation` carries `currency`; the `GET /warehouse/stock` `valuation` object carries `currency`; `GET /dashboard/warehouse-stock` totals and groups carry `stock_value_currency`.
- Warehouse > Stock: the total stock value chip shows the code next to the amount; the Receive stock unit-cost field names the currency in its placeholder.

## Not built
- No conversion, no per-currency amounts, no exchange rates, no second currency. The amount model stays one number per cost.

## Not run
No database was available where this was built: the migration, the API and `apps/api/test/warehouse-currency.test.ts` were not run. The web test (`WarehouseCurrency.test.tsx`) runs against the mock API.
