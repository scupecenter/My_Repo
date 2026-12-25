# O&M PR5-PR8 acceptance

Scope: PR5 operations/dispatch/SLA (999741), PR6 metrics/reports (999742),
PR7 FAC/retention/warranty/CAPEX-OPEX/material reconciliation (999743),
PR8 workspace/Site Hub/mobile/QR/sharing/readiness/hypercare (999744).
Stacked in that order; each is ready, none is a draft, no open PR was
modified to build them.

Dependency, stated plainly: O&M core PR1-PR4 are not on main (verified live
2026-12-26). PR5-PR8 build only on existing contracts: projects and
project_members, sites, the contractors and warranty_dlp and
corrective_work_orders registers, settings and the settings registry, the
one Outbox, audit, QR labels (999685) and payment-milestone PO/IPC
references (#4452). No parallel register, queue, notification, report or
finance system. When PR1-PR4 land, faults and gates link to their asset and
plan rows additively.

Acceptance checks (all must pass before operational acceptance is claimed):
1. Each migration applies on a fresh database in lexicographic order and
   its db/sql mirror is byte-identical; reservations rows exist.
2. With every om.* switch off, every door refuses (fail closed) and no
   screen shows O&M actions; enabling is System Admin + reason + step-up +
   If-Match, audited.
3. A non-member cannot list, read, dispatch, share, switch to or sync a
   project; direct table access by the app role is refused (FORCE RLS,
   db-security cases OM5-OM8).
4. Dispatch without contractor or custody holder is refused; SLA breach
   flags derive from stamps.
5. Metrics match the approved formulas on a worked example; empty
   denominators return null.
6. FAC is blocked by open critical faults and by running DLP without a
   waiver; retention never exceeds the releasable ceiling and the
   requester never approves; material variance blocks closing without
   reason and second-person approval.
7. GO is blocked by any failing checklist item; hypercare exit is blocked
   by open critical faults; shares expire and never leave the project.
8. AI can_execute is false in settings, tables, API answers and UI.
9. Exact-head CI green on each PR in stack order, audit PASS, then merge
   sequentially by the one merge owner. Uploaded is not merged, and merged
   is not operational acceptance.
