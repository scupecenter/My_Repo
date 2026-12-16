# Register status defaults (migration 4220)

## Context

The registers best-practice review (§1.4 A-all-1(1)) found that `default_value`
(0254) and `prefill_from_last` (0776) exist as mechanisms but no migration seeds
a `default_value` for any field: every new record starts with every status
blank, so the holder must pick the starting state by hand on every row.

## Decision

Seed a default on the fifteen status-like fields whose initial value is
obvious. A default is a form-only prefill on new records (the web form fills
every field that carries a default when a record is created, `registerForms.ts`
`columnDefaults`); it never writes to existing rows and never changes a value
already saved. No web or API change is needed: the form already reads
`default_value`, and the submit path strips values of other record types, so a
default on a kind-specific field (company / team / contract, vehicle / booking,
advance) only ever pre-fills rows of that kind.

| Register | Field | Default | Why this value |
|---|---|---|---|
| procurement | order_status | Active | a new order is active |
| issues | issue_status | Open | a new issue is open |
| permits_hse | status | Applied | a new application is applied for |
| risks | status | Open | a new risk is open |
| quality | result | Pending | a new inspection result is pending |
| contractors | company_status | Active | a new company is active |
| contractors | team_status | Active | a new team is active |
| contractors | contract_status | Active | a new contract is active |
| optical_fiber | fiber_status | Requested | a new fiber request is requested |
| rf_design | tssr_status | Pending | a new design's TSSR review is pending |
| car_dispatcher | vehicle_status | available | a new vehicle is available |
| car_dispatcher | booking_state | requested | a new booking is requested |
| financial_advances | advance_state | requested | a new advance is requested |
| tools_equipment | equipment_status | InStore | a newly registered tool is in store |
| warranty_dlp | claim_status | None | a new warranty record has no claim |

## Deliberately not defaulted

- `warehouse.txn_status` (Approved / Dispatched / Received / Cancelled): the
  initial value depends on the movement direction, so no single value is
  obvious.
- Facts, not starting states: `quality.severity`, `as_built.rectifier_status`,
  `change_control.change_type`, `rf_design.site_type` / `tower_type` /
  `tower_owner`, `acquisition.candidate`, `meetings.meeting_type`,
  `contractors.company_type` / `team_type` / `specialization`,
  `financial_advances.advance_scope` / `advance_kind` / `payment_method` /
  `expense_kind`. A wrong guess here would pre-fill a fact the holder did not
  choose.
- Fields that exist only in open PRs, not on main yet: the grid-power register's status field
  (PR #3026), `issues.priority` (PR #3031), `contract_boq.line_status`
  (PR #3038). Setting a default here would silently no-op if this migration
  lands first; the default belongs in (or just after) the PR that creates the
  field.

## Safety

Every `UPDATE` carries the same guard the admin door applies
(`admin_reg_field_default_set`): the value must be an ACTIVE code of the
field's own list catalogue, joined through the field's `list_catalogue` so no
catalogue name is hardcoded. If a catalogue value is renamed later, the
`UPDATE` simply no-ops instead of seeding a dead value. The migration touches
no rows, no tables and no grants.

## Verification

- `pmis/apps/api/test/register-status-defaults.test.ts`: asserts each of the
  fifteen defaults equals the expected value and is an active code of its
  catalogue, and that no `list_code` field with a default lost its catalogue.
- Manual: create a new record of each kind in the register form; the status
  field is pre-filled with the value above and remains editable.
