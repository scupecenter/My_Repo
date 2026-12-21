# PMO-07 Finance — external funding, multi-currency, CapEx/OpEx, ledger reconciliation

Contract **0.15.9613**, migration **9613_pmo07_finance** (mirror `db/sql/9613_pmo07_finance.sql`, byte-identical).
Status: built 2026-12-11. Phase 3, PMO tab row 22.

## What this is

The finance layer the PMO items build on: where the money comes from (external funding),
what currency it is in (multi-currency with conversion), what kind of cost it is (CapEx or
OpEx per budget line), and whether the books agree (ledger reconciliation against the
Invoices register). It sits on the Finance hub and the budgets; it does not replace them.

## Reused, not rebuilt

- **Finance hub (0406)** — the summary cards, the outstanding-advances tile, the finance
  controls. Read as they are.
- **Budgets (0673)** — the planned budget per site and per contractor or supplier
  (`finance.budgets`), and the planned-versus-actual report (`GET /finance-hub/budget`).
  The report only gains two fields here: `cost_class` per line and `cost_class_totals`.
- **Earned Value (0.15.594)** — progress, EV, CPI, EAC and VAC on the budget report are
  unchanged. **This PR adds finance features, not EVM validation: EVM still needs a fixed
  baseline and actual-cost matching first, so nothing here presents the EVM figures as
  validated.**
- **Invoices register** — the ledger matches against current invoices that are not
  Cancelled. No invoice trigger, field or right is touched.
- **Contracts (PMO-12)** — a funding source holds a contract register entity id as
  `contract_ref` text. The contract register itself is PMO-12's; this item only links to it.
- **PMO type (PMO-13)** — the type is the `pmo.type` setting (supportive, controlling,
  directive, strategic, default controlling). It is **not** stored in `pmo.finance`:
  the finance settings reader reports it for display only, and every finance feature
  stays available in every type.

## What is added

### Tables (RLS enabled, no policy — SECURITY DEFINER doors only; grants to `pmis_definer`)

| Table | Holds |
| --- | --- |
| `pmo_funding_sources` | A funding source: name, funder (`external_parties`), site, `contract_ref`, currency, committed amount, status `active` / `closed`, notes. Sources close; they are never removed. |
| `pmo_funding_disbursements` | Money received against a source: amount, currency, received date, note. Only on an active source, never dated in the future. |
| `pmo_fx_rates` | One rate per currency pair per day (unique from / to / effective date). A superseded rate stays as history. |
| `pmo_budget_cost_class` | CapEx or OpEx per budget line (primary key scope + ref). A line with no row is unclassified. |
| `pmo_ledger_entries` | A ledger entry: source (`invoice` / `advance` / `manual`), reference (unique per source), date, signed amount, currency, description. |
| `pmo_ledger_matches` | An entry matched to an invoice (`invoice_entity_id`, unique per entry). The matched amount is in the entry currency. Removing a match deletes only the match row. |

### Setting `pmo.finance` (guarded key, ETag, audited as `pmo_finance_update`)

`{ base_currency (default LYD), match_tolerance_pct (0–100, default 5), require_invoice_match (default true) }`.
Written by `admin_set_pmo_finance` (System Admin or an all-regions delegate of `settings`
edit, a reason, If-Match). The reader also returns `pmo_type` (from `pmo.type`) and `can_edit`.

### Doors (`pmo07_*`, all SECURITY DEFINER)

- `pmo07_finance_settings_json` / `admin_set_pmo_finance` — the setting above.
- `pmo07_fx_rate` / `pmo07_fx_convert` — the latest rate on or before a date, else the
  reciprocal of the latest reverse rate, else NULL. A missing rate is never guessed.
- `pmo07_funding_json` / `pmo07_funding_row` — sources with disbursed, remaining and
  converted totals. A converted total is NULL when any rate it needs is missing
  (`rates_missing` says so).
- `pmo07_funding_create` / `pmo07_funding_update` / `pmo07_disbursement_add` — writes,
  each with a reason and one audit row.
- `pmo07_fx_rates_json` / `pmo07_fx_rate_upsert` — the rate list and one rate per pair
  per day (replacing only that day's row).
- `pmo07_cost_classes_json` / `pmo07_cost_class_set` — the classes and one line's class.
- `pmo07_ledger_json(p_status)` — entries with the derived status (`matched` when the
  matched total reaches the entry amount within the tolerance, `partial` when some but
  not that much is matched, `unmatched` when nothing is; a zero entry counts as
  matched), 200-row cap.
- `pmo07_ledger_entry_add` / `pmo07_ledger_match` / `pmo07_ledger_unmatch` /
  `pmo07_ledger_reconciliation` — the entry, the match, the removal, and the
  reconciliation (counts and amounts per currency, totals, unmatched entries capped at 50).

### Match rules (enforced by `pmo07_ledger_match`)

1. The invoice must be current and not Cancelled.
2. The matched amount follows the sign of the entry and the matched total never passes
   the entry amount.
3. When `require_invoice_match` is on, the matched amount must equal the invoice amount
   converted to the entry currency (the invoice currency is the `finance.budgets`
   currency; the conversion uses the rate on the invoice received date) within the
   tolerance; a missing rate refuses the match with `missing_rate`.

### API (15 operations)

- `GET` / `PUT /settings/pmo-finance` (ETag on both; System Admin or `settings` edit
  delegate on the write).
- `GET /pmo-finance/funding`, `POST /pmo-finance/funding`, `PUT /pmo-finance/funding/{id}`,
  `POST /pmo-finance/funding/{id}/disbursements`.
- `GET` / `POST /pmo-finance/fx-rates`.
- `GET` / `POST /pmo-finance/cost-classes`.
- `GET /pmo-finance/ledger` (`?status=matched|partial|unmatched`),
  `POST /pmo-finance/ledger/entries`,
  `POST /pmo-finance/ledger/entries/{entryId}/matches`,
  `POST /pmo-finance/ledger/matches/{matchId}/unmatch`,
  `GET /pmo-finance/ledger/reconciliation` (`?as_of=YYYY-MM-DD`).
- Reads of funding, rates and cost classes are open to every signed-in user. The ledger
  and the reconciliation follow the caller's regions of the Invoices register and answer
  `available: false` when the caller reads no region. Every write needs System Admin or
  an all-regions `settings` edit delegate, a reason, and is audited.

### Web

Settings > Screens > Finance hub gains the PMO finance section (`PmoFinanceSettings`):
the finance settings, the funding sources with their disbursements, the FX rates, the
cost class per budget line, and the ledger with its reconciliation. The client is
`apps/web/src/api/pmoFinance.ts`; locale keys are under `pmf` (English and Arabic).
Dev-mock handlers for the new endpoints are included in `mocks/handlers.settings.ts`
(in-memory state; disbursement sums are same-currency only; the mock status ignores
the tolerance).

## Covered

- External funding tracking with converted totals and a missing-rate signal.
- Multi-currency: a currency per transaction and per budget, conversion through the
  stored daily rates (direct, then reciprocal, else NULL).
- CapEx/OpEx per budget line, carried on the budget report with class totals.
- Ledger reconciliation: entries matched to actual invoices, with the rules above and
  a per-currency reconciliation view.
- Full settings with reason, ETag, audit and the guarded key; no permission key is
  added (the existing `settings` edit gate is used).

## Excluded (not this item)

- EVM validation: the budget report EVM figures are unchanged and still need a fixed
  baseline and actual-cost matching first.
- Bulk ledger import: one entry per call; a bulk import is a separate item.
- The contract register itself (PMO-12) and the PMO type switch (PMO-13).

## Tests

`apps/api/test/pmo-finance.test.ts` (DB-level doors + HTTP): settings validation,
versioning and audit; FX direct / reciprocal / NULL; funding totals (3000 EUR at 1.1
plus 1800 USD = 5100 USD disbursed, 24480 LYD at 4.8, 4900 USD / 23520 LYD remaining);
cost class set and read; ledger match within tolerance, over-amount and wrong-sign
refusals, unmatch restoring `unmatched`; HTTP 403s for a plain user and
`available: false` on the ledger and reconciliation.
`PmoFinanceSettings.test.tsx` (web): the sections render, adding funding opens the
reason dialog, and the cost-class select opens the reason dialog.
