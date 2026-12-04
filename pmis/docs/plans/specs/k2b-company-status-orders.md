# Spec: company status details, order warning and order value (K2b, automation 2, gap 5)

Status: DRAFT (spec and first code). Approved by the owner (relayed by Main 2026-11-28 15:32: "build now, nothing dropped"). Source of the requirement text: docs/plans/2026-11-28-companies-report-center-automation.md (K2b, automation item 2, gap review item 5). Migration 6009 (mirror db/sql/6009) and the first code are in this PR.

## Requirement (as written in the plan)
K2b: reason, date and approver for suspend and blacklist (additive fields); a warning when a purchase request or order picks such a company; duplicate check; order value field; status history line. Blocking on new orders already exists (a suspended or blacklisted company deactivates its party, Q294) and is not rebuilt.
Automation 2: a suspended or blacklisted company shows a warning when picked on a purchase request or order.
Gap 5: link companies to procurement and warehouse: order value and cost preview.

## What exists (main)
- Contractors register: `company_status` (list) with Suspended and Blacklisted; approval deactivates the external party (065, Q294). Teams belong to a party; Procurement records pick a team (`team_id`, type external_team).
- Audit log keeps every status change with actor and time. Register versions keep the history of each record.
- Company page `/companies/:id` (#621) with Overview, Performance, Record tabs.

## Design (additive, one migration)
1. Status details: three new fields on the Contractors register (rows in `register_fields`): `status_reason` (text), `status_date` (date), `status_approver` (user). Required (reason, date) only when status is Suspended or Blacklisted, enforced by the existing required-when rules of the register, not a new mechanism. The approver is filled by the server from the approving actor at the final level, not typed. No existing record changes.
2. Status history line: the company page shows a line per status change (date, from, to, reason, approver), read from the record versions. No new table.
3. Warning: `GET /companies/{id}/status-warning` (read, same visibility as the company) returns `{status, reason, date}` when Suspended or Blacklisted. The team picker on Procurement (and the order screens) shows a warning chip with the reason next to a team of such a company. Warning only: the existing block of new orders stays as is. Not a permission change.
4. Duplicate check on company create: same normalised name (case, spaces, punctuation) or same registration number among active records returns a warning with a link to the existing company; saving stays possible with a reason (no block).
5. Order value: Procurement gets `po_value` (number, >= 0) and `po_currency` (list from settings, default as today's project currency) as register fields, optional. Cost preview: the company page Orders tab sums `po_value` per company and per status from approved records, read only. Warehouse link: a warehouse request that references a PO shows the PO value beside it, read only.

## Safety (owner rules)
Additive only; no permission, role, grant or default change; nothing public; no CHANGELOG.md or contract `version:` edit; term "Site Master" and product name rules apply. Hide, never delete.

## Open questions (do not block the draft)
1. Currency: one project currency or per order? (the draft uses one optional currency field.) 2. Is the duplicate check name only, or name plus registration number?

## Tests planned
API: fields saved and required when suspended; approver set by the server; warning endpoint; duplicate warning; PO value sum. Web: warning chip on the team picker, status history line, duplicate dialog, Orders tab totals; EN and AR.

Connections checked: Q294 deactivation, #620 compliance chip, #621 tabs, procurement register, audit log.
Docs in this PR: this spec, plan table row K2b, HANDOVER and relations-map lines (with the code).
Arabic changelog entry (PR body only): تفاصيل حالة الشركة (السبب والتاريخ والمعتمد)، تحذير عند اختيار شركة موقوفة أو في القائمة السوداء، فحص التكرار، وقيمة أمر الشراء.

## As built (differences from the design)
- No typed approver field: the approver is the approving person of the record version (`approved_by`), read by `company_status_json` into the status history. Nothing typed, nothing to forge.
- `status_reason` and `status_date` are required at submit only when the status is Suspended or Blacklisted (the validation function is patched in place; the migration stops loudly if its anchors are missing).
- Warning: `GET /registers/contractor-companies/{id}/status` (view on Procurement, GECOL, HLC or Contractors) and a warning chip beside the company of an order. A suspended company is already inactive and not in the pick list, so the chip shows on an existing order whose company was suspended later.
- Duplicate check: already enforced today as an error on the exact company name (024, 'This company is registered already.'); not rebuilt. Registration number does not exist as a field, so name only (question 2 answered by the data).
- Order value: `po_value` and `po_currency` (LYD, USD, EUR) are register fields on Procurement, shown by the generic form.
- Not in this commit: the status history line and the Orders tab totals on `/companies/:id` (that page is #621); the history is already returned by the endpoint. Warehouse PO value display follows.

## Block or warn (Q294 choice, 2026-11-29, migration 0880)
The block on new orders is a Settings choice (Settings > Contractors > Suspended and blacklisted companies): `block` (default, what the system did before) deactivates the party of a Suspended or Blacklisted company so it is not offered and an order that names it is refused (party_inactive); `warn` keeps the party active so the company stays selectable and the status warning of this spec is shown. Terminated, Inactive, Expired and Closed always deactivate. A change needs a reason, is audited, and applies at once to the companies that already have the status. `GET/PUT /settings/company-status-policy`.
