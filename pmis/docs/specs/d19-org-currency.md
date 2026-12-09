# Organisation currency (settings deep review item 19)

**Setting.** `org.currency` = `{code, symbol_position}`. `code` is an ISO 4217 code (three capitals), default `LYD`. `symbol_position` is `locale` (the language writes it, as before), `before` or `after`. The default changes nothing.

**Where.** Settings > Screens > Finance hub, a card beside the Finance hub card. Own save with a reason, If-Match and one audit row `org_currency_update`. System Admin or an all-regions delegate of `admin.settings`.

**Read by.** The Finance hub answers (`currency` was the literal `LYD` in `finance-hub.service.ts` and `finance-controls.service.ts`), the web money formatter `fmtMoney` (the default code and the side of the mark), the dashboard finance tiles, the assignment and trip panels, and every money column without a code of its own. A column that names its own code (migration 0956) keeps it, and keeps the language's way of placing the mark.

**Display only.** No stored amount is converted, no column changes, nothing is exported differently.

**Database.** Migration 2779: `org_currency_json()` (any signed-in user) and `admin_save_org_currency(code, position, reason, version)`. No table, no permission key, no role. Owner `pmis_definer`, EXECUTE to `pmis_app`.

**API.** `GET` and `PUT /settings/org-currency`; the server keeps a cache refreshed every 30 seconds and right after a save (`orgCurrency()`).
