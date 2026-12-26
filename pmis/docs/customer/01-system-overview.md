# 01 — System Overview

> **Document status:** the application (web, API and database) is built; `CHANGELOG.md` and `HANDOVER.md` are the record of what exists. Some screens in this document come from the **prototype** with **synthetic data** (fictional names). Anything the sources do not state is marked "to be confirmed".

## 1. Purpose and scope

- **The system** is an ALM (Asset Lifecycle Management) platform combining PMO governance, PMIS delivery, Site Hub, and operations and maintenance across the full telecom asset lifecycle. It manages telecom site delivery (telecom sites across several regions). It replaces the Excel Site Master as the system of record and puts a **2-level (L1 and L2) approval workflow** on every task. (owner-answers-2026-11-04.md)
- **Regions:** configured as master data. **Delivery scenarios:** New Build, Expansion, Hot Swap, Cold Swap, Relocation. **Overall status:** Not Started, In Progress, On Hold, Completed, Cancelled. (owner-answers-2026-11-04.md)
- **Hosting:** an internal company server, never cloud. (owner-answers-2026-11-04.md, ADR 0001)
- **Out of scope for now:** the mobile app (later, designed for now), HSE incidents and clock-in (deferred to mobile), team capacity and certificates (dropped), generated TE forms (deferred), local password sign-in (deferred). (owner-answers-2026-11-04.md)

## 2. Who uses it

- **Only Company employees** sign in, through Microsoft 365. **Vendors, contractors, Grid Power, Optical Fiber and suppliers never sign in**; staff enter their data and upload their documents, and every task shows the responsible external party (for example A&T Global) so delays are attributed correctly. (owner-answers-2026-11-04.md)
- **Six main roles:** Project Manager; RF & Design / Acquisition Team Lead; CW Team Lead; TE Team Lead; Inventory Supervisor; Project Support. (owner-answers-2026-11-04.md)
- **Sub-roles** (seed data, editable in the UI): RF Engineer, MW Engineer, Acquisition Team under RF & Design; Power Engineer, Grid Power Team, Optical Fiber Team, Site Engineers (CW) under CW TL; Site Engineers (TE), HOTO Engineer under TE TL; Project Procurement Team under Project Support. *Note: the source says "9 sub-roles" but its written list has 10 names; the final count is to be confirmed.* (owner-answers-2026-11-04.md)
- **Company supervising engineers (AAT SE)** only supervise; TE installation steps through On-Air are the TE vendor's (A&T Global) responsibility. (owner-answers-2026-11-04.md)
- **Roles are fully admin-defined.** The six and the sub-roles are seed data. The admin can create a role with an EN/AR name and duties, a parent role (for a sub-role), a default permission profile, default regions and modules, and whether it may hold matrix levels (entry/review/approve). **Example, a Management role:** view the dashboard and progress reports only, read-only on all modules and regions, no entry or approval, never offered in a matrix cell. Roles are deactivated, never deleted while assigned. (owner-answers-2026-11-04.md, ADR 0003)
- **System Admin** is a group of one or more people with full control. The admin can **delegate** any right to any person, role or group, for all regions or selected ones, time-bound or until revoked. Safeguards: nobody grants rights to themselves; a delegate cannot re-delegate unless explicitly allowed; a delegate cannot remove an admin; at least one active admin always exists; every delegated action is logged "X on behalf of System Admin". (owner-answers-2026-11-04.md)
- **Role assignment is many-to-many in both directions:** by role (select many employees at once) or by person (several roles). Each assignment carries its own permission level (view/entry/review/approve/admin), regions, modules and validity dates. (owner-answers-2026-11-04.md)

![Users & Roles, by person](../../design/screens/latest/13-users-by-person.png)

*(Prototype screenshot, synthetic data.)*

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
- *Hot/Cold Swap and Relocation:* see rules.md §4. The blueprint and the Master disagree on Site RFI for Swap sites; the current proposal follows the Master formula, **to be confirmed** (Q3, Q15).
- *Cluster:* each site's optimization gate opens from its own TE PAC; KPI Acceptance is recorded once per cluster and applied to all its sites; the site page shows "6 of 9 sites at TE PAC" as information only.

## 4. The approval flow: Entry → Review → Approve

- Every task goes through **Entry, Review, Approve**. The default is **3 levels** per stage, configurable from 1 to 3. **The unit of approval is the whole task: dates plus documents.** "Submit for review" stays disabled until every mandatory document slot is filled. (owner-answers-2026-11-04.md; rules.md §10)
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

Separate modules, each with its own menu: **Procurement (PR/PO/WO), Contractors, Grid Power, Optical Fiber, Permits & HSE, Warehouse, Quality, Issue Log (several issues per site), Risk Register, Change Control, Readiness & Handover, As-Built, Meetings.** (owner-answers-2026-11-04.md; ERD)

- Each register has its Matrix row (B11) and admin-defined custom fields (section 10).
- **Warehouse:** the need of each TE site is computed from the design: sectors (Cambium or Intracom by the region's vendor), MW half-links, LPU Kit = 2, Router = 1, Cabinet = 1, Battery = 2. The TE Dispatch Complete date is reached when dispatched quantities cover the need of every unit. (rules.md §7). *IP Router Only sites: the proposal is Router = 1 only, awaiting owner confirmation (Q6).*
- **An approved CW DN posts the stock issue** and an approved RN posts the return; until approval the quantities show as "pending" and stock is reserved. Warehouse item master data is edited by the System Admin, and by the Inventory Supervisor only through delegation. (owner-answers-2026-11-04.md)
- **Meetings register fields** have no Master source; the minimal proposed fields await owner confirmation (Q12). (open-questions)

![Site page](../../design/screens/latest/09-site.png)
![Task drawer](../../design/screens/latest/11-site-drawer.png)

## 7. Documents, QC, generated CW forms and DLP

- **Acceptance documents** (TE PAC, SSV, CW FAC, TE FAC, HOTO and so on) are official forms, filled, signed, scanned and uploaded; they close their task through the approval workflow. **QC photos** are photos of a fixed defect: the site engineer uploads fresh photos, the reviewer reviews, the approver approves, and the snag closes. They are different things. (owner-answers-2026-11-04.md)
- **A preliminary acceptance (for example CW PAC) cannot be approved while any snag on the site is open**; the lock reason shows the count. QC photo rules are set per snag type (minimum count, required shots, JPG/PNG/HEIC, maximum size). Photos taken before the snag was raised are rejected by EXIF date; a missing EXIF date is accepted with an "unknown capture date" flag. (owner-answers-2026-11-04.md)
- **Document Library (admin):** each document is defined in data, not code: name, kind, placement (tasks, QC or a register), mandatory or conditional, formats and size, min/max files, expiry, and an optional blank form. On publish the admin chooses new tasks only or open tasks too; approved tasks never change. Default: PDF or image, 20 MB, multiple files. **Documents for stages 4 to 10 are seeded drafts awaiting the owner's review.** (owner-answers-2026-11-04.md; open-questions S1)
- **Upload and download:** one named slot per required document with its status (missing, uploaded, in review, approved, rejected with reason), by drag, click or phone camera. Download from the task, the site Documents tab, or in bulk as a zip; superseded versions are kept; files are named `SITE_TASK_DOC_APPROVEDDATE.ext`; every download is audited. (owner-answers-2026-11-04.md)
- **CW forms are issued by the system:** CW DN (material delivery), CW RN (return), CW PAC, CW FAC and the Snag list. Each form is an HTML template the admin can edit, rendered to PDF on the server, with a configurable numbering sequence (for example `DN-CW-TR-2026-0001`) and a QR code linking to the record. Flow: the responsible person prepares the record → the system generates the numbered PDF → it is printed and signed on paper → the signed scan is uploaded into the same slot → it goes through approval. Item tables come from warehouse movements, not the form; the system fills every data field and the signatories' names from the Matrix; signatures and stamps stay for wet signature. CW PAC cannot be generated while a snag is open; numbers are never reused or deleted (a wrong form is voided with a reason and reissued). **TE forms are deferred.** (owner-answers-2026-11-04.md)
- **Defects Liability Period (DLP):** CW 3 months, TE 12 months from the PAC date, as admin settings (`dlp.months.cw`, `dlp.months.te`), versioned; each PAC keeps the value in force when it was issued. (owner-answers-2026-11-04.md)
- **Approved templates only:** the system issues each template with an ID and version embedded in a hidden sheet; uploads without a valid ID and version are rejected (and written to the System Log), as are old versions after fields change. Every upload goes batch → review → approve with a diff preview. (owner-answers-2026-11-04.md, ADR 0005) *Uploading today's Master (which has no template sheet) has a proposed admin-only temporary path, pending the owner's decision (Q1).*

![Document Library](../../design/screens/latest/08-library.png)

## 8. Staff registry and employee card

- A registry of Company staff holds the 4-digit employee ID, name EN/AR, phone, email, position, team and region. It is the list checked at first sign-in (the ID must exist and not be linked to another account). A draft with synthetic rows is seeded and replaced with real data later. (owner-answers-2026-11-04.md)
- The employee ID appears beside the name wherever a person holds a task (task grid, drawer, Approvals, My Work, Matrix); hovering or focusing it opens a **small card** with the registry data. Phone and email default to visible to every signed-in Company employee; the admin can choose who sees each field or hide it for one employee. Maintained by edit or import from an approved template, audited, **never hard-deleted**. (owner-answers-2026-11-04.md)

![Employee card](../../design/screens/latest/10-hover-card.png)

## 9. Sign-in

- **One box (owner decision 2026-10-25):** the employee types their email, employee ID or registered phone. Workspace looks it up in the staff registry and sends the browser to Microsoft 365 with that person's email as `login_hint`; **Microsoft performs the actual sign-in** (password, MFA, Conditional Access). **Workspace never stores passwords.** The screen behaves the same whether or not a match is found, so it does not reveal who is registered. After the callback, the token's account must match the registry row. (owner-answers-2026-11-04.md, ADR 0002 §9b)
- **First sign-in:** the account is created as "Pending assignment" and sees nothing until an admin assigns the role, team (CW/TE/both), permission level, regions and modules. The employee ID is entered once. (owner-answers-2026-11-04.md, ADR 0002)
- **Local sign-in** (employee ID or phone + Workspace password) is **deferred to a later phase**; the proposed design is kept in ADR 0002 §10, and the staff registry is used now so no rework is needed. (owner-answers-2026-11-04.md)
- **MFA:** enforced through Entra Conditional Access. The API checks the token's `amr` claim behind an admin toggle that is **off until IT enables MFA**. Step-up re-authentication is required for final approval, role/matrix/group changes, delegation, deletes and admin overrides. One break-glass local admin account (TOTP, internal network only) exists; every use is logged and emailed. (owner-answers-2026-11-04.md)
- **Per-user MFA exemption (owner request 2026-10-25):** a System Admin (or delegate) can remove Workspace MFA requirement for a registered user, until revoked or until an end date, with a reason and the admin's own step-up. Nobody exempts themselves; it is audited, the user is emailed, and an "MFA exempt" badge shows. **It does not change MFA enforced by Entra**, which IT changes in Entra. (owner-answers-2026-11-04.md)
- UI language: English by default, Arabic (RTL) as an instant switch; light and dark themes; Cairo font; ERPNext (frappe-ui) colours without the ERPNext logo or name. The final company identity is **to be confirmed**. (owner-answers-2026-11-04.md)

![Sign-in](../../design/screens/latest/01-login.png)
![Approvals, Arabic, dark](../../design/screens/latest/12-approvals-ar-dark.png)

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
- Notifications are in-app and by email. (owner-answers-2026-11-04.md)

## 12. Dashboard and progress

- **The dashboard comes in phase P3** and follows the KPIs of the previous dashboard (kept read-only as a reference): milestone delivery (scope, done, pending, not due, overdue), progress by region, project checkpoints, exceptions and alerts, warehouse complete units, and Swap/Relocation. (stories-dashboard)
- **Project Status** measures progress to HOTO with 8 activities and **45 items** at the editable weights 12/8/5/25/20/12/13/5, and shows Actual, Planned, SPI and Plan Coverage. **Final Closure** is a separate KPI: sites closed, % closed, and pending CW FAC / TE FAC with their age. **Delay by party** and the **project health index** are in version 1, but **their formulas are drafts awaiting owner review** (Q16). Weekly snapshots store values and are never recalculated. (owner-answers-2026-11-04.md; rules.md §6–§9)

![Dashboard (prototype)](../../design/screens/latest/03-dashboard.png)
![Sites list](../../design/screens/latest/04-sites.png)
![My Work](../../design/screens/latest/02-my-work.png)

## 13. Non-functional requirements

| Item | Value | Source |
|---|---|---|
| Max data loss (RPO) | 15 minutes (WAL archiving every 15 min plus a nightly full backup) | owner-answers-2026-11-04.md |
| Max downtime (RTO) | 4 hours in working hours, with a standby server and a restore drill every quarter | owner-answers-2026-11-04.md |
| Backup retention | 14 daily, 8 weekly, 12 monthly, with one copy in another building | owner-answers-2026-11-04.md |
| Project data and documents | Life of the project plus 10 years, read-only archive after closure. *Assumption to confirm against the contract and Company security policy — to be confirmed* | owner-answers-2026-11-04.md |
| Audit log | 10 years, never deleted, append-only enforced in the database | owner-answers-2026-11-04.md |
| System/error log | 12 months, then purged automatically | owner-answers-2026-11-04.md |
| Performance | Pages under 2 s with 1000 sites and 100 concurrent users | owner-answers-2026-11-04.md |
| Security | TLS on the internal network; encrypted backups | owner-answers-2026-11-04.md |
| Max data loss (RPO) | 15 minutes (WAL archiving every 15 min plus a nightly full backup) | owner-answers-2026-11-04.md |
| Max downtime (RTO) | 4 hours in working hours, with a standby server and a restore drill every quarter | owner-answers-2026-11-04.md |
| Backup retention | 14 daily, 8 weekly, 12 monthly, with one copy in another building | owner-answers-2026-11-04.md |
| Project data and documents | Life of the project plus 10 years, read-only archive after closure. *Assumption to confirm against the contract and Company security policy — to be confirmed* | owner-answers-2026-11-04.md |
| Audit log | 10 years, never deleted, append-only enforced in the database | owner-answers-2026-11-04.md |
| System/error log | 12 months, then purged automatically | owner-answers-2026-11-04.md |
| Performance | Pages under 2 s with 1000 sites and 100 concurrent users | owner-answers-2026-11-04.md |
| Security | TLS on the internal network; encrypted backups | owner-answers-2026-11-04.md |

## 14. Rollout

(owner-answers-2026-11-04.md)
1. **Pilot in one region for two weeks.**
2. **Parallel run for one month:** Workspace exports a Master-format file and compares it automatically with the live Master. **The Master is retired after one month with no material differences.**
3. **Training for each role:** short Arabic videos, an in-app guide on first use, a live session for each role group, and a support champion from Project Support.
4. **Acceptance criteria:** critical-path E2E tests pass, the real Master import matches 100% of milestone dates, no open critical bugs, and the performance targets are met.
5. Real data is uploaded through the system once complete; until then, synthetic data only.

**Delivery phases** (`docs/reference/delivery-phases.md`): **P1** sign-in, users, visibility, sites, approval engine, Matrix and Audit Log; **P2** templates and import, registers, System Log and notifications; **P3** dashboards, performance, security review, backup and restore, runbook, and acceptance testing with real data.

## 15. Items awaiting a decision or confirmation

- Entra app registration by IT (B1), plus the server, domain, TLS and backups. (HANDOVER.md)
- Confirmation of religious holiday dates and the number of Eid days. (HANDOVER.md)
- The real staff registry and real Master data. (HANDOVER.md)
- Documents for stages 4–10. (owner-answers-2026-11-04.md "Still open")
- Questions Q1–Q18 in `docs/spec/open-questions.md`, each with a proposed configurable default.
