# O&M operations (999741, PR5 of 8)

PM/CM/EM fault running, dispatch and SLA over the existing engines only.
Off by default (`om.operations`, enabled=false); a System Admin enables it in
Settings with a reason, step-up and If-Match, audited.

Dependency, stated plainly: the O&M core carriers PR1-PR4 are not on main
(verified live 2026-12-26). This carrier builds on contracts already on main:
projects/project_members, sites, the contractors register, settings and the
settings registry, the one Outbox intake, audit, and QR labels. No parallel
register, queue, notification or report engine. When PR1-PR4 land, faults
link to their asset/plan rows additively.

Invariants: on-premise only; every row carries `project_id` (NOT NULL) and,
when a contractor is engaged, `contractor_record_id` plus a custody holder;
ENABLE + FORCE row-level security, definer-only doors, restrictive
project-membership policy for the application roles; no tenant/SaaS column;
no trigger dropped; AI `can_execute` hard false; domains Site Hub, Grid
Power, Optical Fiber.

Platform scope is generalised in `om_platform_scope`: notifications, reports,
exports, rules, automation, search, audit, documents, integrations, AI, Ask,
Connect and Report Center all honour the same FORCE RLS + custody scope +
project scope, and `om_scope_check` is the one door O&M surfaces call first.

Fault lifecycle: reported -> assigned -> dispatched -> in_progress ->
restored -> closed (cancel only before dispatch). Dispatch requires a
contractor and a custody holder. SLA response/restore due times are stamped
at report time from Settings; breach is derived, never hand-written. Every
transition writes an append-only event, an audit row and an Outbox event
(source `om_operations`) while the orchestration switches are on.

API: `GET/PUT /settings/om-operations`, `GET/POST /om/faults`,
`PATCH /om/faults/{id}`, `GET /om/faults/{id}/events`.
