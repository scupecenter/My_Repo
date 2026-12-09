# Site Master restructure, SLA and weight in the workflow editor, dropdown lists (F14 to F18)

Status (checked against main 2026-12-09): 27 of 34 points executed, 7 open.

## Open points (checked 2026-12-09 against main 554222c87aaa)

- F16: grid/vertical toggle on every register (Register.tsx does not use the shared grid)
- F16: car dispatcher and financial advances as workflow steps
- F17: dependent lists
- F18: column value-checklist filter
- undo/redo in the grid
- cell comments with mentions
- changed-since-last-visit highlight

Owner request of 2026-11-15, based on the Master workbook (sheet Master: 187 columns, 3 header rows, frozen at column Z, SUBTOTAL row 4, 26 list validations, 24 conditional-format rules).
Missing data in the workbook does not block work; it will be filled later.

## Shared rule: one source of truth

Every view below reads and writes the same records (site register, workflow steps, registers). An edit saved in Master shows in CW, TE, the task drawer and the dashboard without a refresh step, and the reverse. No view keeps its own copy. Lock/unlock, audit and permissions (B3 region and module) apply the same way in every view.

Every Site Master list and register gets the same toolbar: Grid (spreadsheet-like) / Vertical (current) toggle, multi Site ID paste search, multi-value filters (same set as the dashboard: region, sub region, phase, batch, scenario, delivery model, contractor, owner, status, milestone), lock/unlock, download, template upload, add column, saved views.

## F14 SLA and project weight inside the workflow editor (branch from agent/wf-gaps)

- Creating or editing a task, gate or milestone in the three-column editor shows an SLA section: none / working days / calendar days, duration, start event (previous task done, gate passed, date column, record created), warning threshold %, breach owner and escalation role, pause on "waiting for client". Edit and delete follow the delete rule (hard delete if unused, else deactivate with a reason).
- Same section: "Counts in project weight" yes/no, weight value, weight group (CW, TE, HOTO...), and a live check that the weights of the group still total 100%.
- A standalone SLA admin page lists all SLA rules with the same fields, for bulk review and edit.
- Other places that get the same SLA and weight options: register steps (Car Dispatcher, Financial Advances and any register placed in a workflow), milestones, gates, document types with due dates, inspection templates, generated forms, and breach notifications in subscriptions.
- CHANGELOG 145, contract 0.15.20, migrations 0099 (and 0100 if needed).

## F15 Site Master restructure and Master view (branch from main)

New menu, each with Grid / Vertical toggle and the shared toolbar:

| Menu | Shows (Master columns) |
|---|---|
| Master (was All sites) | All 187 columns, same 3-level headers as the Master sheet |
| Design & Acquisition | RF & DESIGN up to Site Release Date (B to V) |
| SOW | Site data after Site Release: Project Phase, Delivery Batch, Delivery Scenario, CW SOW, TE SOW (X to AF) |
| CW | PRE-CW (from CW procurement) and ACTUAL CW with CW PAC, the utility company and HLC (AG to BY) |
| TE | From RFI through TE installation, On-Air and TE PAC (BZ to EM) |
| HOTO | After TE PAC up to handover to O&M: cluster optimization, launch, HOTO (EN to EZ) |
| Dismantle | CW Dismantle and TE Dismantle as two bands (FN to FW) |
| O&M | After HOTO to final closure: CW and TE DLP/FAC, final closure (FA to FM) |

Column ranges are the default mapping; admins can move a column between menus (column metadata `site_master_section`). STATUS columns (Current Milestone, Next Milestone, Overall Status, issues) appear in every menu.

The grid matches the Master sheet look: phase band row, group row, field row, Phase Gate columns highlighted, frozen identity columns (# to Site Name by default, user can change), a totals row of visible rows (count, sum for numbers), conditional colours.

This replaces the Site Master navigation of 2026-11-05 in `owner-answers-2026-11-04.md`; F15 updates that rule and adds a decision entry to `CHANGELOG.md`.

CHANGELOG 146, contract 0.15.21, migration 0101 (section metadata).

## F16 Registers & Logs in Grid / Vertical, As-Built and Dismantle split (branch from main)

- Every register gets the Grid / Vertical toggle, add/edit/delete rows and columns, lock/unlock of rows or columns, download/upload.
- As-Built opens with two tabs: CW BOQ (31 civil items) and TE BOQ (equipment configuration), as in the As-Built sheet.
- Dismantle shows CW and TE as two tabs (two bands in Grid).
- Car Dispatcher and Financial Advances can be placed in the workflow with dependencies on tasks and milestones; this uses the #134/F14 editor (register steps), no new engine.
- CHANGELOG 147, contract 0.15.22.

## F17 Dropdown lists (branch from agent/register-columns-admin, #132)

- List admin: create, rename, edit values, reorder, colour, deactivate a value with a reason (hard delete only if unused), import values from spreadsheet.
- Value types: text, date, number, person (staff registry), site, contractor/vendor.
- Dependent lists (Region to Sub Region, Vendor to Team), default value, multi-select.
- Bind a list to any column from the column dialog or from the list page ("where used").
- CHANGELOG 148, contract 0.15.23, migration 0102.

## F18 spreadsheet-style working features (suggested, built into the F15/F16 grid)

From how the team used the Master sheet:
1. spreadsheet-style column filter: value checklist with search, blanks, date ranges, filter by status colour.
2. Saved views per user, shareable to a team (columns, order, filters, sort, frozen columns).
3. Collapse/expand each phase band; hide empty columns.
4. Fill down, paste a block from spreadsheet, find and replace in the selection, bulk edit.
5. Undo/redo for the last edits in the session.
6. Cell comments with mentions, and per-cell history (who, when, old value).
7. Highlight cells changed since my last visit.
8. Conditional formatting rules managed by admins (overdue red, due soon amber, done green, gate passed).
9. Download the current view to spreadsheet with the same headers, colours and frozen panes.
10. Selection totals (count, sum, min, max) in the status bar.

## Settings placement rule (owner decision 2026-11-15)

- **Global settings live in one place: Administration > Settings**, as tabs. Anything that applies across the system goes there: work calendar, SLA rules (with the F14 bulk SLA admin inside the existing "SLA rules" tab, not a new tab), weight sets, lists (F17 extends the existing "Lists" tab), register columns, Site Master column-to-menu mapping (F15, new tab "Site Master columns"), workflow, document library, notification policy and the rest.
- **Local settings stay inside their module** (a toolbar "settings" button or panel on that page): per-view items such as saved views, frozen columns, column width and order for the user, a register's own record options. They never duplicate a global setting; when a local screen needs a global one, it links to the Settings tab.
- No setting exists in two places. A new feature first checks for an existing Settings tab and extends it.

## F19 Settings tabs regrouped (owner decision 2026-11-15)

One-word tab names, related items grouped, no duplicates (18 tabs become 11):

| Tab | Contains |
|---|---|
| Calendar | Work calendar (holidays, weekend) |
| Workflow | Workflow editor, structural freeze, idle-task alert |
| SLA | SLA rules with bulk edit, DLP months |
| Weights | Weight sets |
| Registers | Register columns, contractor rules, the utility company order warnings, team/scope match |
| DDL | Lists (dropdown values, types, dependent lists, import) |
| Site360 | Column-to-menu mapping |
| Documents | Document Library, mail kinds |
| Data | Imports, historical load |
| Alerts | Notification policy |
| Security | Staff field visibility, log retention |

Old routes redirect to the new tab and section. CHANGELOG 149, no contract change.

## F20 Dashboard follow-up (after #138)

- The dashboard reads from the same sources as Site Master and the registers (site_master_values view, task steps, register records); no own copy, so every edit anywhere shows on the dashboard.
- New edit options on the dashboard: admin-set targets (sites per batch, monthly On-Air target), KPI thresholds (green/amber/red), which cards each tab shows and their order, saved filter sets; global ones in Settings, per-user layout local.
- New counters: SLA breaches and at-risk (warning %) per stage; weighted progress vs plan (from F14 weights); sites per Site Master menu stage; locked rows/sites count; data quality (empty mandatory cells per menu); advances open after work closed and vehicle-ready rate (Car Dispatcher, Financial Advances); dismantle CW/TE pending; As-Built submitted vs PAC; time-in-state median/P85 (F1); stale tasks (idle N days).
- CHANGELOG 150, contract next free number at build time.

## Migration number registry (assign here before use)

| Number | Owner |
|---|---|
| 0099 | #139 F4 search (merged) |
| 0101 | F15 Site Master sections |
| 0102, 0105 | F17 dropdown lists |
| 0103 | F16 register locks |
| 0104, 0106, 0107 | F15 rows view and sources, calc columns |
| 0108 | F20 dashboard |
| 0111, 0112 | F15 calc columns (AL, BX; procurement scopes, AH, AI, gate readiness) |
| 0109, 0110 | F14 SLA and weight (renumbered from 0099 and 0100, which clashed with #139) |

Next free: 0113.

## Owner decisions 2026-11-15 (late)

- Procurement gets two more scopes: Tower Erection and Site Adaption (needed for PR Status and PO/WO Status as in the Master).
- Gate readiness is complete when the milestone before the gate is complete.

## Merge order and fixed numbers

| PR | CHANGELOG | Contract |
|---|---|---|
| #132 register columns | 140 | 0.15.15 |
| #134 workflow editor | 141 | 0.15.16 |
| #137 F1 transitions | 142 | 0.15.17 |
| #138 F6 dashboard | 143 | 0.15.18 |
| #139 F4 search | 144 | 0.15.19 |
| F14 | 145 | 0.15.20 |
| F15 | 146 | 0.15.21 |
| F16 | 147 | 0.15.22 |
| F17 | 148 | 0.15.23 |

If a PR merges out of this order, only the contract version is renumbered at merge time.

## Done (verified 2026-12-09)

- shared toolbar and one-source grid (SiteMasterGrid.tsx, siteMasterMenus.ts)
- F14: 0109_sla_weight_editor + 0110_sla_weight_read + weight_group + the merged Settings SLA tab
- F15: 0101_site360_sections + siteMasterMenus.ts
- F16: As-Built and Dismantle tabs in Register.tsx
- F17: 0102_dropdown_lists + value types + bind/where-used (lists tab in Settings.tsx)
- F18: saved views, band collapse, fill down and paste, admin conditional-colour rules (FormatRulesEditor.tsx), download current view (useViewExport), selection totals
- settings placement rule and F19 tab merge (Settings.tsx lines 139 and 192, owner-approved merge)
- F20 targets and thresholds (api/dashboardSettings.ts), readiness and quality counters
- late decisions: the two added scopes (0019/0043/0173), gate readiness (dashboardReadiness)
