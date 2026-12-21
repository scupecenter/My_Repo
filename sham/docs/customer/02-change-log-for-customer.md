# 02 — Change Log for the Customer

> **Document status:** the system is at the **end of phase P0** (design complete); **implementation starts in P1**. Screens mentioned come from the **prototype** with **synthetic data**. This document summarises decisions and changes since **2026-10-24**, grouped by topic, in business language; sources are `CHANGELOG.md` and `owner-answers-2026-11-04.md`. The code in brackets (B2…B13) is the decision code where one exists.
>
> **Document status:** the application is built; some screens mentioned come from the **prototype** with **synthetic data**. This document summarises decisions and changes since **2026-10-24**, grouped by topic, in business language; sources are `CHANGELOG.md` and `owner-answers-2026-11-04.md`. The code in brackets (B2…B13) is the decision code where one exists.

> Note: several decisions in the source share the date 2026-10-25 with no finer ordering.

## A. Platform and foundation (2026-10-24)

- NestJS with PostgreSQL on an **internal server, never cloud**.
- Microsoft 365 sign-in for Company employees only; two-factor authentication through Entra later.
- ERPNext colours (frappe-ui 1.0.2) with the Cairo font; the pipeline component follows the style of the previous dashboard.
- **Launch:** a two-week pilot in one region, then one month running in parallel with the Master.
- Delivered in P0: the agent team; the specification (69 tasks, 92 stories, rules, open questions); the data model (75 models) with the mapping of all 187 Master columns; design tokens and the prototype; then on 2026-10-25 ten architecture decision records (ADR 0001–0010), API contract v0.1 and the P0 gate report.

## B. Roles, users and delegation

| Date | Decision | Code |
|---|---|---|
| 2026-10-24 | Role assignment is **many-to-many in both directions**; groups can be used in matrix cells. | — |
| 2026-10-24 | A permission grid per module and screen. | — |
| 2026-10-25 | **Roles are fully admin-defined** (for example a Management role limited to viewing the dashboard). | — |
| 2026-10-25 | **System Admin is a group of one or more people** and can delegate any right to any person, role or group. | — |
| 2026-10-25 | **Visibility for people with several roles:** the union of their roles, each limited to its own regions and modules; scopes never cross. | B3 |
| 2026-10-25 | **Default approver:** the stage's main role; the Project Manager approves Final Closure; editable. | B2 |

## C. Sign-in and security

| Date | Decision | Code |
|---|---|---|
| 2026-10-25 | **Staff registry:** the 4-digit employee ID is shown beside every assignee's name with a small card on hover; no hard delete, deactivate only. | B13 (per owner-answers-2026-11-04.md) |
| 2026-10-25 | **Per-user MFA exemption inside Workspace** (reason and the admin's own step-up; nobody exempts themselves; audited and emailed). It does not cancel MFA enforced by Entra. | — |
| 2026-10-25 (3) | **One sign-in box:** email, employee ID or phone; Microsoft 365 then performs the sign-in. No passwords in the system; the screen does not reveal whether a person is registered. | — |
| 2026-10-25 (3) | **Local sign-in (ID/phone + password) deferred to a later phase.** | — |
| 2026-10-25 (3) | **Phone and email on the card:** visible to all registered staff by default; the admin can choose who sees each field or hide it for one employee. | — |
| 2026-10-24 / 25 | Database security: row-level region filtering, no direct writes to identity tables, checks against self-granting, step-up for sensitive actions, protection of phone/email fields, and form templates. | — |

## D. The approval flow

| Date | Decision | Code |
|---|---|---|
| 2026-10-25 | **Self-approval** allowed when one person holds all levels, with step-up and a "self-approval" flag. | B5 |
| 2026-10-25 | **Rejection after an auto-skip** returns to the person who actually acted, who corrects and resubmits; the skip is logged again. | B6 |
| 2026-10-25 | **Changing the number of approval levels** applies to new and not-yet-submitted tasks; a task keeps its path from first submission. | B7 |
| 2026-10-25 | **A task with no holder** goes to the System Admins' inbox with an immediate alert and is not skipped; under "all members must approve", one rejection rejects the task. | B10 |
| 2026-10-25 | **Matrix rows for registers and Dismantle**, with 1–3 levels set by the admin. | B11 |
| 2026-10-25 | **Absence and reassignment:** no automatic move; the lead decides (keep, reassign, or act on behalf). It does not touch data or reset/pause the SLA. Absence records are optional; an alert fires for tasks idle N working days (default 2, editable). | B12b |

## E. Workflow, milestones and tasks

| Date | Decision | Code |
|---|---|---|
| 2026-10-25 | **Milestones and gates are admin-configurable** (replacing "fixed"): light changes at once, structural changes as a new workflow-definition version. | — |
| 2026-10-25 | **An added task may delay a milestone versus the Master:** a warning when added, explicit confirmation during the parallel run, and the difference is tagged "caused by an added task", not counted as an import error. | B8 |
| 2026-10-25 | **Freeze of structural changes** during the pilot and the parallel run; only a System Admin can lift it with a reason and extra authentication. Light changes and tasks added inside a stage stay allowed. | B9 |
| 2026-10-25 | **Site RFI** works like a task with no document: its date unlocks when its conditions are met, is pre-filled, then reviewed and approved. | (owner-answers-2026-11-04.md) |
| 2026-10-25 | **D-1 is measured** from the Site RFI date, not from Site Release. | (owner-answers-2026-11-04.md) |
| 2026-10-25 | **Project Status** stays up to HOTO; **Final Closure** is a separate KPI (sites closed, %, pending CW/TE FAC and their age). | — |
| 2026-10-24 | SLA (minimum/maximum working days) and Project Status weights are **editable and versioned**. | — |

## F. Calendar and holidays

- **Public holidays** (2026-10-25, B12): Settings → Work calendar to add, edit, delete and import national and religious holidays and weekend days. A 2026–2027 draft with 28 holidays; religious dates are tentative until the admin confirms them, with a reminder 14 days ahead. A change recalculates open tasks only.
- *Open:* confirmation of the religious dates and the number of Eid days (HANDOVER.md).

## G. Documents, quality and forms

- **CW forms (DN, RN, PAC, FAC)** are issued by the system and pre-filled; item tables come from warehouse movements, not the form; **TE forms are deferred**. The four form templates, the PDF print engine, sample data and the 28-item list were added.
- **Defects Liability Period (DLP):** CW 3 months, TE 12 months from the PAC date, as editable settings; each PAC keeps the value in force when issued. Sample PAC/FAC were set to three months.
- **Approved templates only, custom fields and the Document Library** are all admin-managed data with versions and audit (decisions of 2026-10-24/25).

## H. Registers and audit

- **Who can read the Audit Log** (2026-10-25, B4): System Admins and the Project Manager see all; a Team Lead sees their own modules and regions; others need the `view_audit` grant. Every read of the log is itself recorded.
- Registers: the design covers 13 independent registers, including an Issue Log with several issues per site.

## I. Documents, design and handover

- 2026-10-24: the specification in `docs/spec/`, the Prisma schema, design tokens and prototype v2.
- 2026-10-25: prototype screenshots (up to 13), the employee card on the main screens, `HANDOVER.md` for the P1 developer, the staff-registry specification and a 25-row synthetic draft.
- Contract changes: a restricted `return_to` path with an allow-list, and a separate `GET /users/picker`.

## J. Items still open (from the log)

- Implementing **B3** in the database (regions per module) in P1, and **the signed session context** before go-live.
- Absence table, the `reassign` action and the idle-task alert; the holiday table changes; the MFA exemption; phone/email visibility settings: all P1.
- Entra app registration by IT (B1) and the remaining gate questions.
- When local sign-in is enabled later: confirm "phone + password", and obtain Graph `User.Read.All` from IT.

## K. What was removed or moved in the repository cleanup (2026-10-25, entry 4)

- **Removed:** the old dashboard at the repository root with its own change-log and reference files; the first design experiments (site-page concept, visual directions, an unused old colour file); 3 old screenshots.
- **Moved:** the dashboard folder to `docs/reference/legacy-dashboard/` (read-only reference for the P3 dashboard KPIs); the D1–D88 decisions file to `docs/reference/`.
- **Changed:** a new system-specific README, and paths updated in the reference files.
- **Kept on purpose:** the Master workbook and its generator, and the agent skills (the owner's account setup script copies them); they are development tools, not part of the system.
- **Checked:** the prototype passes 120 tests with no failures, and the four print forms work.
