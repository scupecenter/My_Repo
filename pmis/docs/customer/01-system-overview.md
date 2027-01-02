# 01 — System Overview

> **Document status:** this guide describes the installed Telecom Asset Lifecycle Management (ALM) Platform. Activation features stay off until an administrator enters their data or sealed key in Settings, passes the connection test, and activates them.

## 1. Purpose and scope

- **The system** is the Telecom Asset Lifecycle Management (ALM) Platform. Its hierarchy is Steering Committee, Portfolio Management, direct projects or optional Programs, PMO & Governance, Project Delivery (PMIS), Asset Handover & Custody, and Operations & Maintenance (O&M). Decommission / Refresh proposals return from O&M to Portfolio Management and the Steering Committee. Shared Data Platform and Shared Intelligence sit beneath every layer. Work uses two levels: data entry, then review and approval.
- **Regions:** configured as master data. **Delivery scenarios:** New Build, Expansion, Hot Swap, Cold Swap, Relocation. **Overall status:** Not Started, In Progress, On Hold, Completed, Cancelled. (owner-answers-2026-11-04.md)
- **Hosting:** installed from code on the customer's own server. There is no multi-tenant cloud copy and no metering.
- **Activation:** identity, mail, meetings, messaging, ERP, maps, storage, backup, AI providers, and other external services are completed in the product and switched on from Settings after data or sealed-key entry and a successful connection test.

## 2. Who uses it

- **Users** sign in with local accounts or the identity provider configured in Settings. Contractors, customers, and other external parties see only the projects, sites, records, and actions their role and assignment allow; isolation is enforced in the database, not only hidden in the interface.
- **Standard positions** are lean and editable. A user linked to a position at registration inherits its permissions; administrators may then adjust the individual assignment by project, region, module, and validity period.
- **Roles are fully admin-defined.** The six and the sub-roles are seed data. The admin can create a role with an EN/AR name and duties, a parent role (for a sub-role), a default permission profile, default regions and modules, and whether it may hold matrix levels (entry/review/approve). **Example, a Management role:** view the dashboard and progress reports only, read-only on all modules and regions, no entry or approval, never offered in a matrix cell. Roles are deactivated, never deleted while assigned. (owner-answers-2026-11-04.md, ADR 0003)
- **System Admin** is a group of one or more people with full control. The admin can **delegate** any right to any person, role or group, for all regions or selected ones, time-bound or until revoked. Safeguards: nobody grants rights to themselves; a delegate cannot re-delegate unless explicitly allowed; a delegate cannot remove an admin; at least one active admin always exists; every delegated action is logged "X on behalf of System Admin". (owner-answers-2026-11-04.md)
- **Role assignment is many-to-many in both directions:** by role (select many employees at once) or by person (several roles). Each assignment carries its own permission level (view/entry/review/approve/admin), regions, modules and validity dates. (owner-answers-2026-11-04.md)

![Users & Roles, by person](../../design/screens/latest/13-users-by-person.png)


## 3. The 10 milestones and 9 gates

Default order (workflow definition version 1): **Site Release → PRE-CW Completion → CW Completion → Site RFI → TE Completion → On-Air → TE PAC → KPI Acceptance → HOTO → Final Closure**, with **9 gates** between them. (owner-answers-2026-11-04.md; rules.md §2)

- **A gate date equals the previous milestone date.** Some gates also wait for permit dates or the commissioning-power date (for example CW Readiness, TE Installation Readiness, On-Air Readiness), so their date is the latest of the previous milestone and those conditions. This refines the owner-answers-2026-11-04.md wording and is recorded as Q9, pending owner confirmation. (rules.md §2.2, open-questions Q9)
- **A milestone date is calculated, never typed**: the latest of its condition dates once its gate is open. **Exception, Site RFI:** it works like a task. Its date field unlocks when its conditions are met, is pre-filled with the latest condition date, can be edited, then goes through review and approval. It has no document. (owner-answers-2026-11-04.md; rules.md §2.1)
- **Change Control:** each approved Suspension followed by a Resumption shifts the gate. The site is On Hold during the suspension. (owner-answers-2026-11-04.md; rules.md §2.3–2.4)
- **SLA calendar:** working days; the weekend is Friday and Saturday; public holidays come from a table. (owner-answers-2026-11-04.md)
- **Milestones and gates are configurable by the admin.** *Light changes apply at once:* EN/AR names, custom fields, gate conditions, gate SLA, whether a milestone counts in Project Status. *Structural changes* (add, remove or reorder a milestone or gate, or move tasks between stages) publish a new workflow-definition version with a reason and step-up. New sites use the new version; open sites migrate only when the admin chooses, after a preview; a site never changes version silently. Each milestone and gate has a stable internal code that renames never change, and a Master export column. (owner-answers-2026-11-04.md, ADR 0010)
- **Freeze (B9):** structural changes are blocked while a freeze window is set; by default no window is set and the freeze is off. Only a System Admin can set or lift it, with a written reason and step-up, and it is audited. Light changes and tasks added inside a stage (B8) stay allowed. (owner-answers-2026-11-04.md)
- **Editable tasks (B8):** the admin can add tasks or sub-steps inside any stage. Each task has a flag "counts toward the stage milestone" (default yes). Adding a counting task warns that the milestone date may move later than the Master; the admin must confirm explicitly, and the comparison report tags the difference "caused by an added task" so it is not counted as an import error. (owner-answers-2026-11-04.md)

**Scenario rules:** (owner-answers-2026-11-04.md; rules.md §4)
- *Expansion:* Site Release keeps TSSR and LLD only; PRE-CW and CW apply only when adaption work exists; Power-On and TX test only if new power or fiber is needed; TE through Final Closure all apply. Conditions follow the Master scope flags (AA:AF).
- *Hot/Cold Swap and Relocation:* the configured workflow version and scenario rules decide which stages and gates apply.
- *Cluster:* each site's optimization gate opens from its own TE PAC; KPI Acceptance is recorded once per cluster and applied to all its sites; the site page shows "6 of 9 sites at TE PAC" as information only.

## 4. The approval flow: Entry → Review and Approve

- Work uses **two levels**: data entry, then review and approval (approval includes rejection with a note). **The unit of approval is the whole task: dates plus documents.** "Submit for review" stays disabled until every mandatory document slot is filled. (owner-answers-2026-11-04.md; rules.md §10)
- The **Responsibility Matrix** (editable in the UI) decides who holds each level per stage. A cell accepts users, roles, groups or a mix. **Default approver (B2):** the stage's main role; the Project Manager approves Final Closure; seed data, editable. (owner-answers-2026-11-04.md)
- **Matrix rows for registers and Dismantle (B11):** one row per register (Procurement PR/PO/WO, Grid Power, Optical Fiber, Permits & HSE, Warehouse, Quality, Issue, Risk, Change Control, Readiness & Handover, As-Built, Meetings, Contractors) and one row for Dismantle, each with its own Entry/Review/Approve holders and its own number of levels (1 to 3). (owner-answers-2026-11-04.md)
- **Skip:** if one person holds two consecutive levels, the second is skipped automatically and the skip is logged. (owner-answers-2026-11-04.md)
- **Self-approval (B5):** if one person holds every level, their submission is the final approval. It needs step-up, is flagged "self-approval" in KPIs and the audit log, and the matrix screen shows the case in advance. (owner-answers-2026-11-04.md)
- **Rejection (B6):** it goes back one level (approver → reviewer → entry) **and must carry a note**; every task has a comment thread. When the previous level was skipped, the rejection returns to **the person who actually acted**; they see the note, correct and resubmit, and the skip is applied and logged again. (owner-answers-2026-11-04.md)
- **Level changes (B7):** a new level count applies to new tasks and to open tasks not yet submitted. A task snapshots its level path at first submission and finishes on it, even after a rejection. (owner-answers-2026-11-04.md)
- **Task with no holder (B10):** if a level has no eligible holder (for example an expired assignment with no replacement), the task goes to the System Admins' inbox with an immediate alert, shows on the dashboard as "no holder", and is never skipped. Under "all members must approve", one rejection rejects the task. Groups default to "any one member"; the first to act claims the task. (owner-answers-2026-11-04.md)
- **Absence and reassignment (B12b):** nothing moves automatically. The person stays on the task until their Team Lead (or anyone with the `reassign` grant, or a System Admin) decides, per task, per site or for all the person's open tasks: (1) keep them, (2) reassign to another eligible person (a task-level holder change; the Matrix is unchanged), or (3) act on it themselves, logged "lead on behalf of the assignee". Reassignment needs a short reason, is audited, keeps data, documents and comments, and **does not reset or pause the SLA or change progress**. Absence records are optional and informational ("absent" badge, alert to the lead); a separate alert fires when a task is idle for N working days (default 2, a setting). (owner-answers-2026-11-04.md)
- **Batch uploads** can be approved row by row or all at once. (owner-answers-2026-11-04.md)
- **Admin overrides:** unlock a stage or task, skip or mark N/A, accept without document or workflow, reopen an approved task, edit any date, change the rules from settings. Each needs a reason and step-up, is audited with before/after values, shows an "Admin override" badge, is reversible, and is excluded from or flagged in KPIs. (owner-answers-2026-11-04.md)

![Approvals inbox](../../design/screens/latest/05-approvals.png)
![Responsibility Matrix](../../design/screens/latest/06-matrix.png)

## 5. Visibility and permissions

- **Default: everything is visible.** It can be limited per user to one or more regions and to selected modules. (owner-answers-2026-11-04.md)
- **B3 — several roles:** effective permission is the union of the person's active assignments, each limited to its own regions and modules. Scopes never cross: CW in Region A plus a reviewer group in Region B shows CW in Region A and review work in Region B, not CW in Region B. (owner-answers-2026-11-04.md)
- **Permission grid** per module and screen: view, create, edit, delete, approve, export, import, download documents, see the audit log, administer. Grids can be saved as named profiles and applied to many assignments. **Field-level rules** hide or make specific fields (including custom fields) read-only. Navigation shows only what the person may use. (owner-answers-2026-11-04.md, ADR 0003)
- **Delegation is a plain permission grant**, and the database checks every configuration write against the actor's effective permission, not a fixed admin flag. (owner-answers-2026-11-04.md)
- **Audit Log readers (B4):** System Admins and the Project Manager see all of it; each Team Lead sees entries for their own modules and regions; anyone else needs the `view_audit` grant, scoped like any other grant. Every read of the Audit Log is itself audited. (owner-answers-2026-11-04.md)
- A site outside the user's scope answers "not found" (404), not "forbidden". (openapi.yaml)

## 6. Registers

The central registers live in the PMO layer as the single source of truth and appear inside each project filtered to that project: **Procurement, Contractors, Grid Power, Optical Fiber, Permits & HSE, Warehouse, Quality, Issues, Risks, Change Control, Readiness & Handover, As-Built, Meetings, Custody, and Invoices.** Custody and Invoices are independent registers; no second register or ledger is created for a project or for O&M.

- Each register has its Matrix row (B11) and admin-defined custom fields (section 10).
- **Warehouse:** site need is computed from the approved design and configuration. Spares live inside Warehouse, and custody movements keep one identity from delivery through operations.
- **An approved CW DN posts the stock issue** and an approved RN posts the return; until approval the quantities show as "pending" and stock is reserved. Warehouse item master data is edited by the System Admin, and by the Inventory Supervisor only through delegation. (owner-answers-2026-11-04.md)

![Site page](../../design/screens/latest/09-site.png)
![Task drawer](../../design/screens/latest/11-site-drawer.png)

## 7. Documents, QC, generated CW forms and DLP

- **Acceptance documents** (TE PAC, SSV, CW FAC, TE FAC, HOTO and so on) are official forms, filled, signed, scanned and uploaded; they close their task through the approval workflow. **QC photos** are photos of a fixed defect: the site engineer uploads fresh photos, the reviewer reviews, the approver approves, and the snag closes. They are different things. (owner-answers-2026-11-04.md)
- **A preliminary acceptance (for example CW PAC) cannot be approved while any snag on the site is open**; the lock reason shows the count. QC photo rules are set per snag type (minimum count, required shots, JPG/PNG/HEIC, maximum size). Photos taken before the snag was raised are rejected by EXIF date; a missing EXIF date is accepted with an "unknown capture date" flag. (owner-answers-2026-11-04.md)
- **Document Library (admin):** each document is defined in data, not code: name, kind, placement (tasks, QC or a register), mandatory or conditional, formats and size, min/max files, expiry, and an optional blank form. On publish the admin chooses new tasks only or open tasks too; approved tasks never change. Default: PDF or image, 20 MB, multiple files. Document definitions are administrator settings. (owner-answers-2026-11-04.md; open-questions S1)
- **Upload and download:** one named slot per required document with its status (missing, uploaded, in review, approved, rejected with reason), by drag, click or phone camera. Download from the task, the site Documents tab, or in bulk as a zip; superseded versions are kept; files are named `SITE_TASK_DOC_APPROVEDDATE.ext`; every download is audited. (owner-answers-2026-11-04.md)
- **Forms are issued by the system** from administrator templates, rendered to PDF on the server with a configurable numbering sequence and a QR code linking to the record. The signed copy is uploaded into the same slot and approved there; numbers are never reused or deleted.
- **Defects Liability Period (DLP):** CW 3 months, TE 12 months from the PAC date, as admin settings (`dlp.months.cw`, `dlp.months.te`), versioned; each PAC keeps the value in force when it was issued. (owner-answers-2026-11-04.md)
- **Approved templates only:** the system issues each template with an ID and version embedded in a hidden sheet; uploads without a valid ID and version are rejected (and written to the System Log), as are old versions after fields change. Every upload goes batch → review → approve with a diff preview. (owner-answers-2026-11-04.md, ADR 0005)

![Document Library](../../design/screens/latest/08-library.png)

## 8. Staff registry and employee card

- A registry of Company staff holds the 4-digit employee ID, name EN/AR, phone, email, position, team and region. It is the list checked at first sign-in (the ID must exist and not be linked to another account). Real staff data is entered or imported through the system template.
- The employee ID appears beside the name wherever a person holds a task (task grid, drawer, Approvals, My Work, Matrix); hovering or focusing it opens a **small card** with the registry data. Phone and email default to visible to every signed-in Company employee; the admin can choose who sees each field or hide it for one employee. Maintained by edit or import from an approved template, audited, **never hard-deleted**. (owner-answers-2026-11-04.md)

![Employee card](../../design/screens/latest/10-hover-card.png)

## 9. Sign-in

- Local sign-in is available for the first System Admin and for users the administrator enables.
- SSO and SCIM are configured in Settings when the customer uses an external identity provider. The provider account, app registration, consent, and MFA policy are customer prerequisites; the product stores only the connection settings and sealed secret entered on screen.
- Sensitive actions require step-up re-authentication. Sessions, password policy, account recovery, lockout, and MFA requirements are administrator settings.
- UI language is English or Arabic with full right-to-left layout; light and dark themes and white-label identity come from Settings.

## 10. Configuration owned by the admin (or a delegate)

Every create, rename, edit, deactivate or delete of configuration is a System Admin action or that of a delegate. Each change carries a **reason, before/after values and a version**; anything referenced by data is deactivated, never deleted. (owner-answers-2026-11-04.md)

| Setting | What can be changed without code | Source |
|---|---|---|
| **SLA** | Per task: a minimum (target/green) and maximum (limit) in working days, the start event, the calendar, and overrides by scenario or region. Versioned with an effective date; a task keeps the SLA version in force when it opened, so past KPIs are never rewritten. On publish the admin may apply the change to open tasks. | owner-answers-2026-11-04.md |
| **Weights** | The 8 activity weights (default 12/8/5/25/20/12/13/5), the weights of the 45 items, each item's unit and measure, the health index and delay attribution. The screen validates that weights sum to 100% at each level. Saved weekly snapshots keep their values. | owner-answers-2026-11-04.md, rules.md §6 |
| **Holidays (B12)** | Settings → Work calendar: add, edit, delete and import holidays (date, EN/AR name, national/religious, "tentative" flag) and the weekend days. Seed 2026–2027; religious dates are tentative until confirmed, with a reminder 14 days ahead. A change recalculates open tasks only and is audited with a reason. A banner shows when next year's table is empty. | owner-answers-2026-11-04.md |
| **Workflow versions** | Milestones and gates (section 3), task definitions, and the "counts toward milestone" flag. | owner-answers-2026-11-04.md, ADR 0009, 0010 |
| **Freeze (B9)** | Blocks structural changes while a freeze window is set (off by default); only an admin can set or lift it. | owner-answers-2026-11-04.md |
| **Custom fields** | Add fields to any register, to sites and to tasks (like adding a column to the Master): EN/AR label, type (text, number, date, list, multi-list, yes/no, user, external party, file), required, validation, list values, default, order, who sees and edits, appearance in templates, exports and the Master-format export. Deactivated, never deleted; templates regenerate with a new version. | owner-answers-2026-11-04.md, ADR 0009 |
| **Delegation** | Any action in the permission grid to anyone (section 2). | owner-answers-2026-11-04.md |
| **Other** | Document Library, templates, QC photo rules, DLP, the MFA toggle, the geofence radius `geofence_radius_m` (default 300 m), roles and permission profiles. | owner-answers-2026-11-04.md, ADR 0008 |

![Users & Roles](../../design/screens/latest/07-users.png)

## 11. Logs and notifications

- **Audit Log:** records every user action with before and after values; append-only, nobody can edit it (enforced in the database). The **System/Error Log** is separate. (owner-answers-2026-11-04.md, ADR 0006)
- Notifications are one central unit, separate from Connect. In-app, push, email, SMS, and messaging channels follow the notification policy and each user's settings; external channels activate from Settings.

## 12. Dashboard and progress

- The Dashboard shows live readings only; its cards open the owning unit. Governance, delivery, operations, finance, and executive perspectives read the same governed records.
- The Report Center is the reporting and intelligence center for portfolio, Program, project, site, asset, and operations reporting, including forecasting, risk, benefits, gates, resources, SLA, uptime, MTTR, and MTBF where the underlying records exist.
- Project Status, Final Closure, delay attribution, and health indicators are calculated from current records and administrator settings, never typed into the dashboard.

## 13. Non-functional requirements

| Item | Value | Source |
|---|---|---|
| Max data loss (RPO) | 15 minutes (WAL archiving every 15 min plus a nightly full backup) | owner-answers-2026-11-04.md |
| Max downtime (RTO) | 4 hours in working hours, with a standby server and a restore drill every quarter | owner-answers-2026-11-04.md |
| Backup retention | 14 daily, 8 weekly, 12 monthly, with one copy in another building | owner-answers-2026-11-04.md |
| Project data and documents | Life of the project plus 10 years, read-only archive after closure. | owner-answers-2026-11-04.md |
| Audit log | 10 years, never deleted, append-only enforced in the database | owner-answers-2026-11-04.md |
| System/error log | 12 months, then purged automatically | owner-answers-2026-11-04.md |
| Performance | Pages under 2 s with 1000 sites and 100 concurrent users | owner-answers-2026-11-04.md |
| Security | TLS on the internal network; encrypted backups | owner-answers-2026-11-04.md |

## 14. Rollout and activation

1. Install on the customer's server and create the first System Admin.
2. Complete the setup wizard: domain, branding, identity, MFA, licence, and backup.
3. Configure hierarchy, PMO type, positions, regions, calendars, registers, workflow, and notification policy in Settings.
4. Import data only through system-generated templates, with preview and verification before values are applied.
5. Activate each external service from its Settings screen: enter data or sealed key, test the connection, activate, and verify delivery or synchronisation in its log.
6. Train each role and run acceptance on the customer's real projects, sites, assets, and permissions before go-live.

## 15. Customer prerequisites

- A server, domain, TLS certificate, backup target, and restore-drill schedule.
- Identity-provider app registration and consent when SSO/SCIM is used.
- External accounts, app registrations, consent, network reachability, and provider quotas for every connector the customer activates.
- Real staff, project, site, asset, contract, and register data supplied through the system templates.
