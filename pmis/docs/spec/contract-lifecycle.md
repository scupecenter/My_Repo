# Contract lifecycle (PMO-12)

Migration 9636. Sham PMIS gains the contract lifecycle itself: until now the system held contractor
records (the `contractors` register: companies, performance, the BOQ register), but no lifecycle for a
contract — no states, no amendments, no renewal, no closure. This item builds the lifecycle.

## States

`draft -> awarded -> active -> amendments -> renewal -> closure`, as the enum `pmo_contract_state`:

`draft`, `awarded`, `active`, `suspended`, `expired`, `renewal_pending`, `closed`, `terminated`.

The allowed moves are `pmo_contract_allowed_transition()` and are enforced twice: the API checks
before the write (clean 422) and the `pmo_contract_transition_check` trigger refuses anything else at
the database. `closed` and `terminated` are ends: nothing moves out of them, and a closed or terminated
contract takes no further edits — renewal fields included, enforced by the API (422) and by the
`pmo_contract_closed_guard` trigger. Awarding stamps `award_date` when none was given. A draft or awarded contract is edited directly; once active, a contract
changes only through amendments (the API allows only the renewal fields to be edited in place).

## Tables (new, migration 9636)

- `pmo_contracts` — one row per contract: ref (unique), titles, project label, site, contractor link,
  value and currency, advance amount and advance link, dates, state, row version, current amendment
  number, renewal date and terms, closure. `CHECK (end_date >= start_date)`,
  `CHECK (renewal_due_date <= end_date)`, and a closed/terminated contract must carry `closed_at`.
  There is no projects table on main, so a contract carries the 32-character project label, not a
  project id. The default currency comes from the settings (`LYD` in the seed).
- `pmo_contract_amendments` — amendment tracking: number (unique per contract), type (`scope`,
  `value`, `time`, `parties`, `renewal`, `other`), value delta, new end date, status
  (`draft`, `approved`, `rejected`, `applied`), effective date, reason.
- `pmo_contract_events` — the append-only history of the lifecycle (created, awarded, activated,
  suspended, resumed, amendment applied, renewal started/completed, expired, closed, terminated).
  Append-only is enforced for the app role: its row-level-security policies are read and insert
  only, and its update/delete privileges are revoked (the data reset still clears the history
  with the contracts it belongs to).

## Triggers

- `pmo_contract_transition_check` — refuses an illegal state move.
- `pmo_contract_touch` — `updated_at` and the row version on every update.
- `pmo_contract_renewal_due_default` — a renewal date defaults to the end date; a renewal date that
  still equals the old end date follows the end date when the term is extended.
- `pmo_contract_amendment_apply` — applying an amendment moves its value delta and new end date onto
  the contract, advances `current_amendment_no`, and records the event. It fires once per amendment
  (only on the move into `applied`), only while the contract is awarded, active or in renewal, only
  forward in amendment order, and never below a zero value. A new end date before an explicit
  renewal date is refused (the API answers a clean 422 first), and a `renewal` amendment must
  extend the term.

## Links (read, never rebuilt)

- Contractor: `contractor_record_id` is the uuid of a `contractors` register company record; the API
  resolves the latest version to a name. No foreign key: register rows are versioned, and a link that
  no longer resolves reads as null instead of breaking.
- Project/site: `project_label` (text) and `site_id` (a real foreign key to `sites`, `ON DELETE SET
  NULL`).
- Finance: `contract_value` and `advance_amount` live on the contract; `advance_record_id` is the uuid
  of a `financial_advances` register record whose open balance is read through `fin_balance()` and
  shown only to callers who may view that register (otherwise null). The lifecycle writes nothing to
  the finance registers.

## Expiry alerts and renewal

- `pmo_contract_expiry_alerts` is a live view: days to expiry and days to renewal per live contract.
  The alert level (`expired`, `critical`, `warning`, `ok`) is applied by the API from the settings,
  never baked into the view, so a settings change needs no migration.
- Renewal is a workflow, not a state jump: `POST .../renewal/start` moves an active or expired
  contract to `renewal_pending`; `POST .../renewal/complete` writes a `renewal` amendment with the new
  end date (and an optional value change), applies it through the amendment trigger, and returns the
  contract to `active`. The new end date must extend the term (after the current end date). With
  more than one approval level, completing a renewal also needs the `approve` grant, because it
  writes and applies the renewal amendment in one step; the approval authority is exercised, never
  bypassed.

## API

Module `contract_lifecycle` (view / create / edit / approve grants; region-scoped on the linked site,
site-less contracts are global like the contractors register). The region scope binds writes too:
creating a contract on a site, or moving one to a site, outside the caller's regions answers 403.
The contractor name is shown (list and detail alike) only to callers who may view the contractors
register. Malformed ids, paging and dates answer a clean 422, never a database error. All writes
run in the request transaction; `PUT` takes `If-Match` on the row version.

- `GET /contract-lifecycle` — list (state, site, contractor, search, expiring-only, limit/offset).
- `GET /contract-lifecycle/summary` — counts by state, live totals by currency, expiring / expired /
  renewal-due counts, and the PMO type.
- `GET /contract-lifecycle/expiry` — the classified expiry and renewal alerts.
- `GET /contract-lifecycle/:id` — detail with the resolved contractor, site and advance, amendments
  and the last 50 events.
- `POST /contract-lifecycle`, `PUT /contract-lifecycle/:id`.
- `POST /contract-lifecycle/:id/transition` — `{to_state, reason, closure_reason}`.
- `POST /contract-lifecycle/:id/amendments`, `PUT .../amendments/:amendmentId`,
  `POST .../amendments/:amendmentId/approve|reject|apply`.
- `POST /contract-lifecycle/:id/renewal/start|complete`.

## Settings (ui.features, migration 9636)

Two sections, seeded and validated in place (same pattern as the contractor watch, 8905):

- `contract_lifecycle`: `enabled`, `expiry_warn_days` (30), `renewal_warn_days` (45),
  `critical_days` (14), `default_currency` (`LYD`), `amendment_approval_levels` (1),
  `require_reason` (true). With 1 approval level a draft amendment can be applied directly; with 2
  or 3 it must be approved first. While `enabled` is off, every lifecycle door answers 403
  `module_forbidden` and the page shows the disabled notice and asks for nothing. Edited in
  Settings > Screens > Contract lifecycle. Both sections are in the OpenAPI `UiFeatures` /
  `UiFeaturesPatch` schemas (`UiContractLifecycle`, `UiPmo`, contract 0.15.9636) and the generated
  `schema.d.ts`.
- `pmo`: `type` — Supportive, Controlling, Directive or Strategic (default Controlling). The type is
  a setting only: it is returned with the summary and shown on the page, and no code path gates any
  feature or setting on it. Every feature and every setting stays available in every PMO type.

## Web

- `/contract-lifecycle` — summary cards, the critical/expired alert strip, the filterable table, the
  detail with links, amendments and history, and the lifecycle actions. Nav entry `contract_lifecycle`
  (registers group); the server nav list gains the key in `me.service.ts` `NAV_KEYS`, and the
  migration adds the `nav_item_catalogue` row.
- Settings > Screens > Contract lifecycle — the page above.

## Non-goals and follow-ups

- The lifecycle does not replace the contractor records, the BOQ register, or the finance registers,
  and it does not write to any of them.
- The contract ref is supplied on create (unique, letters/digits/`-`/`/`); wiring the number-sequence
  generator is a follow-up.
- The create form takes the site, contractor and advance ids as text copied from their screens; a
  picker for each link is a follow-up.
- The lifecycle is not part of the project data reset: its links are uuids with no foreign key, so a
  reset leaves them resolving to null instead of breaking. Adding the lifecycle to the reset is a
  follow-up owned by the data-reset workstream.
