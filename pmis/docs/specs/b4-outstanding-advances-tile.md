# B4 Outstanding-advances money tile

Status: BUILT in this PR (migration 0816, contract 0.15.1004). The spec below is what was agreed; the build follows it.

## Agreed requirements
A read-only aggregate tile of the money in the field (outstanding financial advances) per custodian and per site. It respects the register permissions: visible only to the finance officer and the project manager (owner decision 2026-11-26 23:15). Read only: it writes nothing.

## How it is built
- One new tile on the existing Finance hub page, next to the advances and invoices cards: "Money in the field", one row per custodian and site with open (unsettled) advances: the count and the money still in the field (`fin_balance` of each advance).
- Same visibility as everything on the hub: the counted rows are exactly the rows the register screen would show the caller (the register's own module and region visibility through `wf_actor_regions`, the latest version only). No new permission: the finance officer and the project manager are the people the responsibility matrix already lets view the register, and each row's amount follows `fin_amounts_visible()`, the rule the register itself applies; the amount is null when the rule shows the caller no amount in that row, so the tile never leaks an amount.
- New `GET /finance-hub/outstanding` (`getFinanceHubOutstanding`, `FinanceHubOutstanding`): `rows` is null when the caller cannot view the register's module.
- New definer function `finance_hub_outstanding()` (migration 0816, mirror `db/sql/816_finance_hub_outstanding.sql`): reads the caller's own view right inside, like `finance_hub_advances()`.
- The `finance_hub` section of ui.features (Settings > Screens > Finance hub) gains the widget key `outstanding`, seeded on; `ui_features_seed()` and `ui_features_validate()` are patched in place (idempotent), so keys of other migrations stay.
- English and Arabic everywhere; no AI feature, no external BI, additive only, no permission widening.

## Coverage
- API `finance-hub.test.ts`: the setting accepts the new widget key; the tile groups by custodian and site, counts only open advances at their balance, leaves settled ones out; a caller without the module gets `rows: null`.
- Web `financeHub.test.tsx`: the tile lists each custodian and site with the formatted amount and count; the amount-hidden note when the rule shows the caller none; the empty state.

## Decisions and source
- Approved by Ahmed (proposal list approved 2026-11-26 23:16, build ordered 2026-11-28), relayed by the parent. Item B4 of the A/B review.
- Rules kept: reuse existing mechanisms (Finance hub page, `fin_balance`, `fin_amounts_visible`, `wf_actor_regions`, the ui.features section), nothing new beyond B4, Docs line and Arabic changelog entry in the PR body (no CHANGELOG.md edit).
- HANDOVER.md: not touched in this PR; its status line is stale relative to main, and recent PRs (#519, #516) leave it to the owner.
