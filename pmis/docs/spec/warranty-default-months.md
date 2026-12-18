# Default warranty months by contractor and scope (GR-4 follow-up)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `pmis/HANDOVER.md` for current behavior.

Display and prefill only. No grant, role, permission, visibility or security change. No record is created or changed by the table.

## Agreed
Decision 4 of the Warranty / DLP row (GR-4): "months by scope type and contractor from Settings". The period starts at PAC and FAC ends it. #973 (migration 1137) built the register with a `months` field; this adds the Settings table that fills it.

## Choices made where the agreed text was silent (open to correction)
- Scope type = a scope flag of Settings > Workflow > Scope flags (LS-6, 1093), evaluated on the site with `site_flag()`. It is not WarrantyKind. A new flag added there is usable here at once.
- Contractor = a company record of the Contractors register (the same record the register's "Contractor / Supplier" link picks).
- Precedence: contractor + scope, then scope only, then contractor only, then no prefill. With several scope rows matching a site, the flag first in the Scope flags order wins.
- An empty table prefills nothing (off by default).

## Built (migration 1366, contract 0.15.1366)
- Setting `warranty.default_months` = {rows: [{contractor | null, scope | null, months}]}. At most 200 rows; months a whole number 1 to 240; a row names a contractor, a scope or both; no pair twice; the scope must be an active flag.
- `GET /settings/warranty-default-months` (needs the Warranty / DLP view) and `PUT` (admin.settings edit for all regions, reason, If-Match, one audit row `warranty_default_months_update`), through the guarded functions `warranty_default_months_json()` and `admin_save_warranty_default_months()`.
- `GET /warranty-dlp/default-months?site_id=&contractor=` returns {months, source}. The function runs with the caller's rights, so the region rules on the site apply.
- Settings > Registers > Contractors: a table with a contractor select, a scope select, months, add and remove, hover hints, EN and AR.
- New Warranty / DLP record form: Months is prefilled from the table when the site (and contractor) are chosen, marked "prefilled", and stops changing as soon as the person types their own value. Editing an existing record never prefills.

## Not changed
The register, its fields, `expiry.radar` (warranty already feeds it from 1137), end-date calculation, permissions and Matrix rows.
