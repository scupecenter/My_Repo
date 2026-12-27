# Seeded roles, teams and permission presets

Migration 1221 (mirror `db/sql/1221_seed_role_presets.sql`, byte-identical). Seed rows in the existing tables `roles` and `groups`, plus the Financial Advisor holder door below. No existing profile, grant or assignment changes.

## Levels (presets through the existing `roles.default_profile_id`)
- Level 1, data entry only: profile `data_entry`. All engineers and staff under the leads.
- Level 2, entry, review and approve: profile `team_lead`. Team leads. The Project Manager keeps the existing PM role and its profile `project_manager`.
- Admin, everything: profile `system_admin`. Administrator status itself still comes from membership of the System Admins group, which can have more than one member.

## New roles (code, name, profile)
RFD_TL RF & Design Team Lead (team_lead); FIN_ADVISOR Financial Advisor, SITE_ENG Site Engineer, CW_ENG CW Engineer, WL_ENG WL Engineer, IP_ENG IP Engineer, TE_ENG TE Engineer, DESIGN_ENG Design Engineer, ACQ_ENG Site Acquisition Engineer, DATA_ENTRY Data Entry (all data_entry); REVIEWER Reviewer (reviewer; review itself comes from the Responsibility Matrix); ADMIN Admin (system_admin).

## Already seeded earlier, so not added again
Project Manager (PM), CW Team Lead (CW_TL), TE Team Lead (TE_TL), Dispatcher (FLEET_DISPATCHER), Inventory Supervisor (INV_SUP, the warehouse role; its name is already "Inventory Supervisor"), CW Site Engineer (SITE_ENG_CW), TE Site Engineer (SITE_ENG_TE), Power Engineer (POWER_ENG), MW Engineer (MW_ENG), RF Engineer (RF_ENG). They keep their profile, name and defaults.

## Teams
User groups with no members and no admin flag (an empty group grants nothing): TE Team, CW Team, RF & Design Team, Acquisition Team, Procurement Team.

## Safe for existing users
No assignment is added, moved or removed, so no current right changes. The new role codes are not in `role_code_protected`, except `FIN_ADVISOR`, whose code is locked because platform rules name it (PMO money routing and advisor-only disbursement); every other role and team can be edited, deactivated or deleted in Settings (a role in use can only be deactivated, as before). Dashboard tabs are set to the PMO set only where an admin has not already chosen tabs (`role_dashboard_access_set` audit row). No new table, so no data_reset classification, REVOKE or Settings where-used entry is needed; roles and groups are already classified.

## Financial Advisor is a PMO position (Ahmed 2026-12-19)
`FIN_ADVISOR` belongs to the PMO: requests for project expense money
(custody/advances) go to the PMO, the PMO chooses the executor from its
agreed positions (Financial Advisor for money), and the PMO issues, uploads
and closes the request. The money stock is the PMO's central stock;
allocation to projects happens through the request. The position carries
the PMO dashboard and the central money modules (`financial_advances`,
`invoices`) as defaults, with least-privilege scope (no all-regions or
all-modules default; an admin sets scope in Settings).

`pmo_financial_advisor_ids()` is the one holder door: active users
(`status = 'active'`, not deleted, not break-glass) with a currently valid
`FIN_ADVISOR` assignment on an active role, inside the scope the admin gave
that assignment (a region scope, and the `financial_advances` module or all
modules), each holder once. `pmo_financial_advisor_ids(project)` narrows the
same door to one project: the assignment region scope must cover the
project's region (a project with no region needs an all-regions assignment;
an unknown or null project covers nobody), so an advisor scoped to one
project's region is refused for another project.
`pmo_assert_financial_advisor(actor)` and
`pmo_assert_financial_advisor(actor, project)` refuse anyone else at database
level; the disbursement door in the money-request carrier must call the
project form before giving project money. All four functions are
`SECURITY DEFINER`, owned by `pmis_definer`, revoked from PUBLIC.
