# Delivery phases and gates

The phases of the delivery and the gate that closes each one. The roles named below are the kinds of work, not tools.

## Phases and gates

**P0 · Foundations**
- domain-analyst: user stories with acceptance criteria per module, task catalogue (code, stage, SLA, documents, template, master field), and the open-questions list.
- tech-lead: ADRs for stack, auth, approval engine, template versioning, and audit log, plus OpenAPI v0.1.
- database-engineer: ERD and Prisma schema v0.1, plus a mapping from the Master columns to database fields.
- ux-designer: finishes prototype v2 and the design tokens.
- *Gate:* the product owner approves the spec, ERD, and the key prototype screens.

**P1 · Core**
- Sign-in and the 4-digit ID mapping, users and roles, regions and visibility.
- Sites and the task grid, the approval engine (levels, self-skip, one-level-back rejection, notes), the editable Responsibility Matrix, and the Audit Log.
- *Gate:* E2E tests pass for submit → review → approve → next task opens, rejection back one level, and the visibility filter.

**P2 · Data entry and registers**
- Template service: issue, embed ID and version, validate, preview the diff, then batch review and approve. Master import goes through the same service.
- Registers: Grid power first, then Optical fiber, Procurement, Permits, Issue, Risk, and Change Control. Change Control drives gate shifts.
- System Log and notifications (in-app and M365 email).

**P3 · Dashboards and hardening**
- Dashboard KPIs that match the Project Site Delivery Dashboard.
- Performance work, security review, backup and restore, the deployment runbook, and user acceptance testing with real data.

## What needs people
- Register the Entra ID app in the company tenant. This needs an M365 admin.
- Provide or approve the production server, domain, and backups.
- Supply the real data and the official document forms.
- Settle the open decisions in `owner-answers-2026-11-04.md`.
