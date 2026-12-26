# O&M workspace (migration 999749, carrier 8/8)

Workspace Switcher **[Portfolio | Delivery | O&M]** with role routing, the
O&M dashboard inside the existing Dashboard engine
(`/dashboard?workspace=om`), Site Hub (`/sites?layout=hub&scope=om`),
mobile/QR field check-in, customer sharing through the existing dashboard
share links, bidirectional control through the one Outbox with
steering/authority escalation, and `om.*` settings visible by permission.

## Rules

- No parallel surface: Portfolio/Delivery/O&M are perspectives over the
  existing engines (Dashboard, Site Hub, registers, QR labels 999685,
  dashboard share links, `steering_committees`, the one Outbox). The only
  new state is the per-site lifecycle, its append-only events and the field
  check-ins, attached to the existing site/project identities.
- UX never replaces FORCE RLS: `om_site_lifecycle`,
  `om_site_lifecycle_events` and `om_field_checkins` are ENABLE + FORCE
  row-level security, definer-only, revoked from the app roles. The doors
  re-check actor, region, project membership and external status.
- Setting `om.workspace` ships **OFF**; activation only from Settings.
  While OFF every write door refuses and the switcher is not shown.
- AI/Ask is hidden from external (GUEST) accounts and `can_execute` is hard
  false for everyone, whatever is stored.
- Disciplines are Grid Power and Optical Fiber only.

## Lifecycle

`IN_EXECUTION -> READINESS -> PAC (+spare) -> HYPERCARE_DLP -> FAULT ->
CUSTOMER_SITE (+Sub-WO) -> FAC -> RETENTION`, one step at a time:

- PAC requires an available or reserved spare (setting
  `require_spare_at_pac`).
- FAULT requires `fault_ref` and emits the corrective-work draft request
  through the Outbox; the existing `corrective_work_orders` register stays
  the only work-order surface and nothing is auto-approved.
- CUSTOMER_SITE requires `customer_site_ref` and `sub_wo_ref` (Sub-WO).
- FAC requires `evidence_ref`; RETENTION records the retention percent.

Every step writes an append-only event, an audit row and one deduped
Outbox event (`om.lifecycle_<stage>`, source `om_workspace`).

## Escalation (bidirectional)

`POST /dashboard/om-workspace/escalate` with `direction: "out"` (sites
edit) escalates to a steering committee through the Outbox
(`om.escalation`); `direction: "in"` (sites approve or System Admin)
records the steering/authority answer back (`om.control_in`). Both are
append-only events with audit rows.

## Doors

- `GET /dashboard/om-workspace` — switcher, role default, stage counts
  (only sites the caller may view), `om.*` settings visibility (admin: all
  with values; sites viewer: keys + enabled flag; external: none), Ask
  gate.
- `POST /dashboard/om-workspace/sites/{site_id}/lifecycle` — the one
  lifecycle door (no parallel transition endpoint)
- `POST /dashboard/om-workspace/escalate`
- `POST /dashboard/om-workspace/checkin` — QR/mobile check-in; the QR
  token reference is never returned or stored in events/audit/Outbox.

## Folded union (999744-999746, #4478/#4479 into #4476)

One carrier now holds all three workspace implementations, with no
functional loss and no duplicate table or migration number:

- 999744 readiness: switcher over `project_members.is_default`, Site Hub
  aggregate, mobile delta + acknowledgement ledger, internal named-user
  sharing, Operational Readiness/Go-No-Go/Hypercare gates, `/om` page.
  Stacked on PR5-PR7 (999741-999743) for `om_faults`/`om_scope_check`.
- 999749 (renumbered from 999727, which is #4475): switcher/role routing,
  dashboard counts, QR/mobile check-in, escalation, `om.*` visibility.
- 999746 (renumbered from 999990, which is #4464): permission-shaped
  workspaces, register counts, site rows, customer links, Settings >
  Screens card, register-module-gated lifecycle door.

`om_workspace_cfg()` is one normalised config over `om.workspace` and
`om.workspace`; the most recently saved row decides `enabled`,
so either Settings screen switches the whole workspace, and it ships OFF.
`GET /dashboard/om-workspace` is one union read. The one lifecycle door
writes the one lifecycle state, so the stage is never split.
