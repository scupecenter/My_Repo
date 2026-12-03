# Relations map (data links between registers and tables)

Status: reference. The tables and the foreign-key appendix were generated from the database on 2026-11-26 (all migrations up to 0172 applied locally; main now holds 300 migration folders, the highest 0713, so links added since then are in `CHANGELOG.md` and in the register link catalogue in Settings, and the appendix count below is the 2026-11-26 count), read together with 0173 and 0180 and the code). It changes nothing.
Where a link is missing or typed by hand, section 4 lists it as a proposal (the owner principle: registers feed each other, settings are editable, a value is typed once).
The state of the GECOL and HLC links is the state on main when this was written; the build agent that owns the Procurement to GECOL / HLC flow may change it.

2026-11-28 (0.15.824, migration 0593): the progress engine also reads (derived, no constraint) `sites` × `task_instances` × the weight set in force to build the per-site complexity coefficient `_dscf`, which scales the cross-site Project Status figures; see `docs/spec/rules.md` §6.2.
2026-11-28 (0.15.825): the weekly status draft endpoint reads (derived, no constraint, nothing stored) `sites` × `stage_definitions` × `task_instances` × `task_definitions` × `issues` × `issue_task_map` plus the SLA colour of 0.15.87 to assemble the per-site weekly status draft; see `docs/specs/b5-weekly-site-status-draft.md`.

## 1. Two kinds of link

1. **Foreign keys.** A real `REFERENCES` constraint (appendix, section 5: 300 of them). The database refuses a dangling id.
2. **Register links.** Registers share the generic tables `register_records` (one row per version) and `register_definitions`. Their data lives in the JSON
   column `data`, so a link between two registers is a field in `data` that holds the id of the other record (for example `procurement_record_id`), kept by a
   database function, not by a constraint. A field marked *derived* in `register_fields` is written by the database and cannot be typed: the value is stored
   once, in its source.

## 2. The spine

```mermaid
flowchart LR
  regions --> sites
  sites --> task_instances
  workflow_definitions --> sites
  workflow_definitions --> task_definitions --> task_instances
  sites --> register_records
  register_definitions --> register_records
  external_parties --> external_teams
  external_parties --> external_party_contracts
  external_parties -. party_id .-> procurement_records
  external_teams -. team_id .-> procurement_records
  sites --> procurement_records
  external_parties -. responsible_party_id .-> snags
  external_parties -. party_id .-> quality_inspections
  external_parties -. party_id .-> issues
  sites --> snags
  sites --> issues
  sites --> quality_inspections
  sites --> wh_movements --> wh_movement_lines --> warehouse_items
  warehouse_items --> warehouse_serials
  users --> notifications
  users --> user_role_assignments --> roles
```

A dotted arrow is an id column with no `REFERENCES` constraint (the id is checked by the writing function, not by a constraint; confirmed from `\d` of `snags`, `issues`, `quality_inspections`, `procurement_records`). Every site-scoped table carries `site_id` and `region_id` together (composite key to `sites(id, region_id)`), which row-level security reads.

## 3. Links that exist today

| From | To | Kind | Field | Typed or derived |
|---|---|---|---|---|
| HLC record | Procurement records of the site | register link, many (`hlc_pr_links`, Q150) | `pr_no`, `hlc_approval_date`, `procurement_record_id` | derived |
| Dashboard layout of a user | Dashboard card catalogue | personal state, no register | `dash_user_layouts` (`order`, `hidden`), `dash_user_templates` | chosen by the user; a card the catalogue no longer has is dropped when a template is applied (0717) |
| Dismantle part (outsourced) | Procurement order | register link | `procurement_order_id`, contractor | contractor derived from the order |
| Navigation gadgets (back to top, focus mode, quick-toggle bar, collapse or expand all) | Settings > Screens > Interface, this browser | local view choice (`pmis.nav.gadgets`) | four on/off switches | chosen, never sent to the server |
| Dashboard card tools | Site Master list (`/sites?dashboard_status=`), the card's own figures | derived link; notes are local (`pmis.dash.card_notes`) | click a part of the status chart to open the matching sites; per-card note and one-card PDF | notes chosen, kept in this browser only |
| Dashboard period compare | The same dashboard read for an earlier reference date (`GET /dashboard?ref_date`) | derived, URL param `cmp` (week or month) | change chips beside progress and the status counts | derived, nothing stored |
| Sidebar collapse all / expand all | The menu headings and sub-headings of the shared layout | local view choice (`pmis.nav.collapsed`, the list the single toggles use) | two buttons beside the menu search | chosen, never sent
| Dashboard milestone cards | Baseline plan of the milestone (`plan`) | derived display rule | "vs plan" is shown only when the plan count is above zero; with no sites the page says "No sites yet" | derived |
| Register records, task instances, task delay periods, contractor teams and contracts | Contractor company (`external_parties`) | foreign key | `external_party_id`, `party_id` | chosen |
| Procurement, snags, quality inspections, issues | Contractor company | foreign key (0182, `_idfk`) | `party_id`, `responsible_party_id` | chosen |
| Field trip booking (Car Dispatcher) / advance (Financial Advances) | The site and the origin plan step | register link (0824) | `field_trip_ref`, `visit_reason`, `origin_task_code`, `site_id` (the booking keeps it in `data`, the advance on the record) | derived, written by `field_trip_request()` |
| Assignment letter slot | The trip's booking and the site's Documents tab | document slot (0824) | `register_entity_id` = the booking entity, `site_id` on the slot itself (dispatcher records are global) | derived, claimed for the site by `field_trip_request()` |
| Plan-row request dots | The trip's booking / advance / letter slot | read door (0824) | `field_trip_status(site_id)`; escalation `field_trip_escalate(record)` one matrix level up | derived |
| Plan-row warning mark and Create-plan chips | The site's procurement and access records | read door (1077) | `trip_blockers(site_id)` inside `field_trip_status()` and `dp_needs_action()`; the switches `daily_plan.settings.request_gate` | derived |
| Register records | Tasks (`task_instances`) | register link (`register_records.task_id`, 0019) | rows of `register_task_sources`, editable in Settings (0770) | the task takes the record's date at final approval; open tasks only |
| Company onboarding statuses | Contractor company (`external_parties`) and onboarding items (`company_onboarding_items`, Settings) | foreign key (0746) | `party_id`, `item_code` | chosen; approver and date recorded; "applies to" company types seeded empty |
| Company templates (contacts, documents, checklist) | Contractor company, contacts, documents, statuses | template import and export | TPL-COMPANY-CONTACTS, -DOCUMENTS, -ONBOARDING | filled by the template; a refused row refuses the file |
| Company contacts, company documents | Contractor company (`external_parties`) | foreign key (0745) | `party_id` | chosen; hidden with `is_active`, never deleted |
| Company documents | Company document types (`company_document_types`, Settings) | foreign key (0745) | `type_code` | chosen; "required for" company types seeded empty |
| Company compliance (expired, expiring, missing) | Company documents and types | computed on read (`company_compliance`) | none stored | derived; feeds the red chip and the daily alert |
| Daily plans, rows and columns | Entity locks (`entity_locks`, `entity_column_locks`) | lock table (0565, used by 0566) | `entity_kind`, `target_id` | set with a reason; checked by `dp_for_change` |
| Warehouse items and movements | Entity locks (`entity_locks`, `entity_column_locks`) | lock table (0565) | `entity_kind`, `target_id` | set with a reason; System Admins exempt |
| Procurement | Contractor team (`external_teams`) | foreign key (0182, `_idfk`) | `team_id` | chosen |
| Quality inspection | Snag | foreign key (0182, `_idfk`, ON DELETE SET NULL) | `quality_inspections.snag_id` | not checked in the catalogue. Same site: a row trigger refuses a snag of another site on insert or on a change of snag_id or site_id (0882, F5) |
| Issues card (dashboard) | Issues register records of the caller regions | read only, computed | `issues_weekly_trend()`; Pareto from `by_category` and `by_reason` | derived from `raised_date` and `resolution_date` (0869) |
| Car dispatcher, Financial advances | Procurement order | register link | `procurement_record_id` | typed (text) |
| Warehouse stock card (dashboard) | Warehouse movements and lines, items, stock levels | read only, computed | `wh_stock_summary()`; link to Warehouse > Stock | derived; flows by posted date, on hand and available from `wh_stock_levels` (0716) |
| Financial advances (expense, settlement) | Advance | register link | `advance_id` | checked in entry (approved advance of the same site, 0407); disbursed rule at submit; picker `advance-options` |
| Financial advances (advance page) | Expense / settlement draft | prefilled create (D59) | `advance_id`, site, today, balance to return | web buttons on an approved, disbursed advance; the draft goes through the normal create and the 0407 check |
| Any site-scoped register (site page) | New record draft | prefilled create (B3, 0776) | site, flagged columns (`register_fields.prefill_from_last`), contractor (`external_party_id`) from the site's latest record | site page New record menu or `?record=new&site=`; the draft goes through the normal create, the server never fills the values |
| Alert rules (Settings > Security > Alerts) | Advances, invoices | notification kinds (0408) | `advance_unsettled`, `invoice_due_soon` | weekly per open advance, once per invoice and due date; days default to the Finance hub `settle_warn_days` |
| Alert rules (Settings > Security > Alerts) | Warehouse reorder limits | notification kind (0475) | `stock_below_reorder` | weekly per active item at or under its reorder level (Warehouse > Reorder); audience system admin or the warehouse module; no region |
| Dashboard permits section, status count (N-001 fix) | Permit records, sites | read only, computed | none | follows the dashboard permits view; no setting of its own |
| Alert rules (Settings > Security > Alerts) | Any register with a date field: permits (`valid_to`), contractors (`contract_end`, team `safety_cert_expiry`), invoices (`due_date`), C4 calibration due when it exists | notification kind (0700) | `date_approaching` {register_key, date_field, days_before} | once per record and date for approved records from today to N days ahead; past dates do not fire; the form lists date fields from `register_fields`, so a new date field needs no code |
| Matrix (Settings > Workflow > Matrix coverage and the Matrix screen) | every module of an active register vs the permission profiles | notice kind `module_no_grants` (0702) and `modules_without_grants` on `GET /matrix/coverage` | System Admins | one bell notice per admin and module the first time a module has no grant in any profile; a badge on both screens; grants nothing, seeds stay empty |
| Finance hub, money tile (B4, 0816) | Financial advances (advances), sites, users | read-only aggregate | `finance_hub_outstanding()`, widget `outstanding` of the `finance_hub` setting | open advances per custodian and site with the money still in the field; the register's own module/region visibility and `fin_amounts_visible` amounts rule; writes nothing |
| Data quality report (Settings > Data > Quality) | Sites, tasks, document slots, the orphan report of 4.5 | read-only report, setting `data_quality.report` (0476) | five closed checks | writes nothing; the regions of the person; names what is wrong, never a value |
| Invoices | Procurement record | register link | `procurement_record_id` | checked in entry (0407); picker `invoices/order-options`; listed in `record_related` |
| Invoices | Contractor company | register link | `supplier_party_id` | optional, checked against active `external_parties` (0407); fills `supplier` when empty; picker `invoices/supplier-options` |
| Dashboard comparison card (regions and contractors, item 10) | Dashboard regions, contractor scorecard | read only, computed from the sections already loaded | `ops_compare` card code in the dashboard catalogue (0810) | follows the dashboard view and the contractors view; no setting of its own |
| Invoice ages in the financial summary | Invoices register (`invoice_date`, `due_date`, state) | read only, derived | none (no migration) | same readers as the financial summary |
| Finance hub invoice aging bands | `ui.features` section `finance_hub`, key `aging_days` (2 to 6 ascending day bounds) | Settings > Screens > Finance hub | 1020 | one count per band, read by `GET /finance-hub/summary` and the hub card; same guarded setting, no new permission |
| Invoices | Procurement record | register link | `procurement_record_id` | checked in entry (0407); PR No. and PO / WO No. read from the order (`order_pr_no`, `order_po_wo_no`, 0430); required when Settings > Register rules says so (`order_required`); picker `invoices/order-options`; listed in `record_related` |
| Invoices | Contractor company | register link | `supplier_party_id` | optional, checked against active `external_parties` (0407); fills `supplier` when empty; required when Settings > Register rules says so (`supplier_required`, 0430); picker `invoices/supplier-options` |
| HLC record | Procurement record | register link, listed in `record_related` (0407) | `procurement_record_id` (id of the Procurement version row) | derived |
| Issues, snags, quality, orders, contract end | Contractor performance view (0180) | computed on read, no stored value | thresholds in setting `contractors.performance` | derived |
| Warehouse DN / RN documents | Stock, per-site quantity, serials | posted by approved documents | `wh_movement_lines`, `warehouse_site_qty`, `warehouse_serials` | derived |
| Risks | Risk score and level (0780, A2) | computed on read, no stored value | `risk_score` = probability x impact; `risk_level` = the band of the dashboard risk matrix (`riskBand`) | derived |
| Register records (procurement, warehouse, dismantle, issues, quality, car dispatcher, financial advances, risks) | Related records panel (0324) | computed on read, no stored value | `record_related(register, entity)`; the link list is the setting `registers.links` (0431, Settings > Register links) | derived |
| Change Control | Procurement order, task | register link, typed by pick-list | `procurement_order_id`, `affected_task_code` (0325); the order shows the change-pending mark through `record_related` | chosen |
| Issues | Task | text field filled by a task picker | `blocked_gate_or_task` (the task code) | chosen |
| Register decisions, task approvals, snags | Notifications | `x_notify_watchers`, policy in setting `notifications.policy` | `notifications` | derived |
| Custom metric widget (dashboard) | Any register (records, region scope of its module), sites | read only, computed | `custom_widgets_json()`, `dash_custom_cards()`, `admin_save_custom_widgets()` | derived; definitions in setting `dashboard.custom_widgets`, each one a card of the dashboard catalogue (0886) |
| Page help bubble | The page title and its settings gear | derived display, nothing stored | a ? beside the title opens three lines made from the title; a page may pass its own | chosen, never sent
| Dashboard share link | Users (creator, revoker) | foreign key | `created_by`, `revoked_by` (0561) | chosen |
| Photo or document image file | Its location record (`media_geo`, 0477) | derived, one per file, removed with the file | `file_id`, `lat`, `lon`, `media_kind` | derived; distance to the site is computed when listed |

**Declared links (0409, D60 phase 1).** Every register link field is declared once in `register_links` (register, field, target register, target record type, same site, label fields, `enforce`). `record_related()` reads the declaration, `GET /registers/{key}/links` and `GET /registers/{key}/link-options/{field}` serve the web (generic `RecordLinkSelect`, used for any declared field without a hand-coded picker), and a link with `enforce = true` is checked in entry (the id is a current approved record of the target that the caller can see, of the same site when `same_site`). The links above are declared with the check off (declared only, so no old row is refused); `register_link_orphans()` reports the ids that point nowhere, to decide when to switch a link on. A new link is one row. Phase 2 (0410) adds the filters `data_in` and `data_not_like` and the label tokens (`a|b`, `field>key`, `@party`), so the generic picker replaces the hand-coded order and advance pickers in the drawer (the Dismantle order and RN pickers, the risk picker and the supplier picker stay: they filter by part, by status or read another table).
**Empty-link reminder (decision 4, 1083, 0.15.929).** Alert kind `link_empty`: the sibling of `link_orphans`. It reads `register_links` (active) and counts current, not voided records of the register whose link field is empty; once per link and week. Settings > Alert rules offers it; nothing new is stored.
**DLP ending and failed result alerts (decision 4, 1086, 0.15.930).** `dlp_ending` reads `task_instances` of the final-acceptance tasks B15 and D18 (`sla_start_date`, as the dashboard Closure section does). `result_failed` reads `register_records.data` of any register by a field and failing values, skipping records whose snag field is filled. Both notify only through `alert_rule_notify`.

**Relations map of a site (0859, L8).** The Linked records tab of the site page opens with a map drawn from the declared links (`register_links`) and the records of the site, served by `site_relations_map(site)` (`GET /registers/site-relations/{site_id}`): one row per link whose source register has records at the site, with the records holding a link, how many are broken (a dangling id, a voided target or a target the caller cannot see) and a link to Settings > Registers > Links to fix it. Read only, nothing stored, same register view and region rule as the lists. A company map is a follow-up (excluded here: the company page has no site scope).

**Linked records tab (0651, D60 phase 3).** The site page has a "Linked records" tab served by `site_linked_records(site)` (`GET /registers/site-linked/{site_id}`): for each enabled register the caller can read, the count of records of the site and the latest 10, with a flag for registers reached through a declared link. Read-only; it widens no rights (the caller's own register rights and site scope apply).

**Orphan badge (0660, D60 follow-up).** `GET /registers/links/orphans` (System Admin; `register_link_orphans_report()`, read only) gives, per declared link, the rows that hold an id and how many of them are not a current record of the target. The Settings links editor shows it as a badge beside each link (`RegisterLinkOrphanBadge`: green when 0, red with the count), so an admin sees when the check (`enforce`) can be switched on.

**Suggested links (1625, L2).** While a declared link field is empty, the record form proposes up to 3 records (`GET /registers/{key}/link-suggest/{field}`, `register_link_suggest()`): the same candidates and rights as the picker, ranked exact number typed in the record, contains, same site, most recent. One click fills the field; nothing is saved by itself and the check on save still applies.

**Extra links (0596, L10).** Five more declared links, each an optional field that holds the id of a record of the other register, same site, check off (`enforce` false until the orphan check): Lessons learned `incident_id` to Incidents, Lessons learned `issue_id` to Issues, Incidents `permit_id` to Permits & HSE (the permit to work), Car dispatcher `parent_booking_id` to the booking it extends, Financial advances `parent_advance_id` to the advance it tops up (these two fields existed since 0075 with hand validation only; they now get the picker too). They use the generic picker, show in the Related records panel of both registers, in the orphan report and the filters, and join the upload / download templates (`tpl_sync_all()`). Switch a check on in Settings after the orphan report is clean.
**Links 1088 (LS-1 item 1).** Link fields can point at a cluster, a company contact or a site document, and the booking vehicle is a declared link: rf_design (cluster_link_id, site_owner_contact_id, hld_doc_id, frequency_license_doc_id), acquisition.owner_contact_id, car_dispatcher.vehicle_id. Optional text fields holding the id of the other record, declared in `register_links` (enforce off). Picker, Related records panel (both sides), orphan report and filters come from 0409.
**Links 1089 (LS-1 items 8, 9).** Table link sources task_definition and phase_gate: deliverables.task_code and gate_code (the existing fields, value = code) and meetings.minutes_doc_id (site document). Same picker, list and route as 1088; register links keep their own check.
**Link column (LS-3).** The column dialog creates a Text column and, when asked, the `register_links` declaration of that column in the same step (`PUT /settings/register-links`, enforce off). The catalogue stays the one place that declares links; no new column type.
**Audit entity modules (1085).** `settings` key `logs.audit.entity_modules` maps an audit entity type to a module; `audit_log_fill` (0045) reads it, and the scoped History and Audit Log readers filter on the module key. 1085 adds company and its documents, contacts and score, document, task delay period, site draft, warehouse RMA, reorder limit and region vendor, snag type and severity, report, export schedule and daily plan.
**Links 1087 (LS-1 item 1).** Owner company links, risk owner user and affected sites picker: rf_design.site_owner_company_id, acquisition.owner_company_id (contractors company), deliverables.acceptance_record_id (acceptance_tests), risks.risk_owner_user, risks.affected_site_list. Optional text fields holding the id of the other record, declared in `register_links` (enforce off). Picker, Related records panel (both sides), orphan report and filters come from 0409.
**Links 1082 (LS-1 item 1).** Links for deliverables, tools and equipment, daily plan and risks: deliverables.contractor_id -> contractors (company); tools_equipment.contractor_id -> contractors (company); tools_equipment.warehouse_record_id -> warehouse; daily_plan.contractor_id -> contractors (company); risks.contractor_id -> contractors (company); risks.meeting_id -> meetings. Optional text fields holding the id of the other record, declared in `register_links` (enforce off). Picker, Related records panel (both sides), orphan report and filters come from 0409.
**GECOL procurement link (1080, LS-1 item 1).** `gecol.procurement_record_id` (optional text, section Request) is declared in `register_links` to `procurement` (labels `po_wo_no`, `pr_no`, any site, enforce off). Picker, Related records panel (both sides), orphan report and filters come from the generic mechanism of 0409.

**Invoiced total on the order (0889, L10).** A Procurement record shows `invoiced_total`: the sum of the amounts of the approved, current, not cancelled invoices that name the order (Invoices `procurement_record_id`). Derived on read, never stored or typed. Only a caller who already has Invoices view sees it, and only over the invoices of the regions that view covers; for anyone else the field is absent. No permission changes.
**Remaining links (0888, L10).** Five more declared links, optional fields, check off: As-built `warehouse_record_id` to the warehouse movement that delivered the item (same site); Meetings `issue_id`, `risk_id`, `change_id`, `procurement_record_id` to the issue, risk, change or order a meeting is about (a meeting spans sites, so not tied to one). Change control to Procurement was already declared in 0409. Same picker, Related records panel, orphan report and filters as the other links.
**Links 1081 (LS-1 item 1).** Links for acquisition, RF design and readiness handover: acquisition.permit_id -> permits_hse; acquisition.rf_design_id -> rf_design; rf_design.acquisition_id -> acquisition; readiness_handover.as_built_id -> as_built; readiness_handover.snag_record_id -> quality. Optional text fields holding the id of the other record, declared in `register_links` (enforce off). Picker, Related records panel (both sides), orphan report and filters come from 0409.

**New linked record (L6, no migration).** The Related records panel of a record also shows one button per active declared link that points at its register: "New <register> linked to this record". It opens the other register's new-record form with the link field already naming this record and its site; nothing is saved until the person saves or submits, so rights, steps and validation are the normal create path. Read from the link catalogue (`GET /settings/register-links`); no new endpoint.

**Orphans alert (0650, D60 follow-up).** `register_link_orphans()` (0409) counts, per declared link, the current rows whose id is no current record of the target. The alert kind `link_orphans` of the generic alert rules (`Settings > Alerts > Rules`; params `register_key`, `field_code`, `min_rows`) sends one in-app notification per link at or above `min_rows`, once per working week while it keeps dangling, to the rule's audience. `GET /settings/alert-rules/link-orphans` (System Admin) returns the same counts with up to 20 example record ids per link. Nothing is changed or cleared by the alert (hide, never delete), and no `enforce` value moves: the report is what the owner checks before switching a link on. The Settings editor of the links (#359) is not on main yet, so the per-link badge and the warning when switching `enforce` on are for that editor to add.

**Budget and cost (0673).** The setting `finance.budgets` (Settings > Screens > Finance hub; `GET`/`PUT /settings/finance-budgets`, reason, If-Match, audited as `finance_budgets_update`) holds one planned amount per site and per contractor or supplier. `GET /finance-hub/budget` and the Budget card of the Finance hub compare it with the actual cost: the current invoices of the Invoices register that are not Cancelled, by the invoice's site and by its supplier company `supplier_party_id` (read only; no invoice trigger or field is touched). Rows follow the caller's regions of the Invoices register. No table, no grant, no permission change. **Earned Value (0.15.594, no migration).** Site lines also carry progress (the approved share of the milestone-counting tasks of the site, the site map rule), earned value (planned x progress), CPI (earned / actual), EAC (planned / CPI) and VAC; a contractor line has no progress, so no earned value.
**SLA breach notice (0672).** The alert kind `sla_breach` of the generic alert rules (`Settings > Alerts > Rules`; params `party_type`, `min_late_days`, `min_snags`) sends one in-app notification per active contractor or supplier whose snags are past their target date (same snag rule as the contractor performance view, 0180), once per working week, with the audience, templates and journal (`alert_rule_fires`) of 0342. Text placeholders `{{party}}`, `{{type}}`, `{{snags}}`, `{{days}}`; never an amount. Mail is the existing `alert_rule` kind in `mail.notification_kinds`. No table, no grant, no permission change.

**Anomaly alerts (0801, dashboard item 6).** Three more kinds of the generic alert rules (`Settings > Alerts > Rules`): `region_progress_drop` reads `progress_snapshots`, `stuck_site` reads `sites` and `task_instances`, `contractor_rejection_spike` counts `task_reject` rows of `audit_log` per `external_parties` company. Weekly, notifications only, same audience, templates and journal (`alert_rule_fires`) as 0342. Spec: `docs/spec/anomaly-alerts.md`.

**Personal labels (0740).** `user_labels` and `user_label_links` belong to the caller (`users`). A link names a record or a site by id and a context, so a label never changes the record and is never seen by others.
**Context menu.** No table and no link. It only offers the controls the row already shows to the caller, so it cannot widen a right.

**Card swipe.** No table and no link. A swipe triggers the same action the card's own control triggers, so rights are unchanged.
**On-Air celebration.** No table and no link. It listens to the site status the page already loads.
**Availability chip (people).** No new table and no new link. The chip reads the existing `absences` list (`absences.user_id` to `users`) through the existing route, so it shows only what the caller may already see.

**Profile grid helpers (N-043).** No new table and no new link. The editor changes only the ticked boxes before the same save; the used-by count reads `roles.default_profile_id` from the existing `GET /roles`.
**Role list meaning (N-041).** No new table and no new link. The column reads `roles.description_en` and `roles.description_ar` from the existing `GET /roles` list; the people count is the existing `active_assignment_count`.

**Role dialog tabs (N-042).** No new table and no new link. Layout only: the same role fields and the same `PATCH /roles/{id}` body, in three sections.
**Personal record templates (0741).** `user_record_templates` holds the caller's own templates (register key, name, record type, plain values). It links to `users` (owner) only. It holds no record, site, party or file id, so it creates no link between registers. Starting a record from a template or a previous record copies plain values into the form; the normal create still runs.

## 4. Gaps and proposals

1. **Warehouse receipt to Procurement order.** A PL / OPEN receipt (stock coming in) names no order, so what arrived against a PO is not visible in
   Procurement. Proposal: an optional order picker on the receipt, PR / PO / supplier shown read-only from the order, and a received-against list on the order.
2. **GECOL record to Procurement.** `gecol.pr_no` and `gecol.contractor` are typed fields on main, while the owner decision (2026-11-26) is that GECOL and HLC
   read them from Procurement by Site ID. Owned by the build agent of the Procurement to GECOL / HLC flow.
3. **Car dispatcher and Financial advances to Procurement.** `procurement_record_id` is a typed text field; a picker over the orders of the site would
   remove the typing.
4. **Contract end.** *(done, migration 0212)* `external_party_contracts` is the single source of the contract dates; `external_parties.contract_start` / `contract_end` are a mirror the database rebuilds on every contract change (earliest start, latest end of the active contracts; an open-ended contract leaves the end empty). The performance view reads the contracts first.
5. **Constraints.** *(done, migration 0182)* The six id columns that had no `REFERENCES` constraint got one after an orphan check (added NOT VALID, then validated when the column holds no orphan; `fk_orphan_report()` re-checks later). Still without a constraint: `team_scope_checks.team_id`, a snapshot of the team that matched when the check ran, kept as history.
6. **Notifications.** Each module raises its own notice; no single function applies the policy (channel, digest, escalation).

7. **One link catalogue.** *(done, D60 0409/0410, screen 0713)* The table `register_links` is the single list of the links (register, field, target register and record type, required state, same site, check on save, on or off). It draws the form picker of any link field, feeds the Related records panel, drives the check on save (entry only) and the orphan report. Settings > Register links (0713) switches a link on or off, sets the check and same site, and declares a new link, with a reason and the audit; nothing is deleted and the register, field and target of a link never change. HLC's many-to-many `hlc_pr_links` stays its own mechanism. `PUT /settings/register-links` takes the whole answer of `GET` back (N-030, 0.15.866): `version` is the precondition when there is no If-Match header, `can_edit` is ignored.

## 5. Appendix: every foreign key (parent, then children)

Generated from `pg_constraint`; the part in brackets is the referencing column(s). Regenerate with the query at the end of this file.

- **admin_overrides**: `site_gate_state` (historical_open_override)
- **announcement_recipients**: `announcement_responses` (announcement_id,user_id)
- **announcements**: `announcement_recipients` (announcement_id), `announcement_targets` (announcement_id)
- **audit_log**: `audit_field_changes` (audit_id), `audit_log_chain` (audit_id)
- **baseline_versions**: `baseline_entries` (version_id)
- **change_requests**: `site_scope_exceptions` (change_request_id)
- **clusters**: `sites` (cluster_id)
- **comments**: `comment_mentions` (comment_id)
- **daily_plans**: `daily_plan_rows` (plan_id)
- **data_reset_requests**: `data_reset_request_files` (request_id)
- **delegations**: `delegation_grants` (delegation_id), `delegation_regions` (delegation_id), `delegations` (parent_delegation_id)
- **departments**: `user_invitations` (department_id), `users` (department_id)
- **doc_sequences**: `doc_number_issues` (seq_key), `doc_sequence_counters` (seq_key)
- **document_files**: `document_files` (superseded_by)
- **document_slots**: `document_files` (slot_id)
- **document_type_versions**: `document_slots` (doc_type_version_id)
- **document_types**: `document_blank_forms` (doc_type_id), `document_site_overrides` (doc_type_id), `document_slots` (doc_type_id), `document_type_drafts` (doc_type_id), `document_type_placements` (doc_type_id), `document_type_versions` (doc_type_id), `library_form_templates` (doc_type_id), `library_generated_docs` (doc_type_id)
- **external_parties**: `daily_plan_rows` (company_party_id), `external_party_contracts` (party_id), `external_teams` (party_id), `register_records` (external_party_id), `task_delay_periods` (external_party_id), `task_instances` (external_party_id)
- **external_teams**: `external_team_specializations` (team_id)
- **field_definitions**: `field_list_values` (field_id), `field_permissions` (field_id), `master_columns` (source_field_id)
- **groups**: `delegations` (target_group_id), `group_members` (group_id)
- **import_batch_rows**: `site_drafts` (batch_row_id)
- **import_batches**: `import_batch_jobs` (batch_id), `import_batch_rows` (batch_id), `register_records` (historical_direct_batch_id), `site_drafts` (batch_id), `task_instances` (admin_approve_batch_id), `task_instances` (historical_batch_id), `task_instances` (historical_direct_batch_id)
- **job_runs**: `log_integrity_runs` (job_run_id)
- **library_form_templates**: `library_generated_docs` (template_id)
- **list_catalogues**: `list_catalogues` (parent_catalogue), `list_values` (catalogue_code), `master_columns` (list_catalogue), `register_fields` (list_catalogue), `template_task_fields` (list_catalogue)
- **list_values**: `list_values` (parent_value_id)
- **master_columns**: `master_header_aliases` (letter), `template_task_fields` (master_col)
- **master_reconciliation_runs**: `hrf_stage_marks` (run_id), `import_uploads` (run_id), `master_reconciliation_diffs` (run_id), `master_reconciliation_rows` (run_id), `mi_apply_jobs` (run_id)
- **matrix_cells**: `matrix_cell_assignees` (cell_id)
- **meetings**: `meeting_actions` (meeting_id); 0883 (F3): the action items inside the meeting record (`action_items_list`) name an issue (`issue_id`) and a risk (`risk_id`) by id, no constraint, checked at save by `reg_clean_cell`
- **message_threads**: `message_participants` (thread_id), `messages` (thread_id)
- **permission_profiles**: `field_permissions` (profile_id), `permission_grants` (profile_id), `roles` (default_profile_id), `user_role_assignment_profiles` (profile_id)
- **regions**: `daily_plan_rows` (region_id), `daily_plans` (region_id), `delegation_regions` (region_id), `doc_sequences` (region_id), `notifications` (region_id), `progress_snapshots` (region_id), `region_aliases` (region_id), `role_default_regions` (region_id), `saved_view_region_targets` (region_id), `site_drafts` (region_id), `site_snapshots` (region_id), `sites` (region_id), `sla_rules` (region_id), `status_updates` (region_id), `task_cover_decisions` (region_id), `task_delay_periods` (region_id), `user_role_assignment_regions` (region_id), `warehouse_region_vendors` (region_id), `watches` (region_id)
- **register_definitions**: `import_batches` (register_key), `matrix_cells` (register_key), `register_fields` (register_key), `register_records` (register_key), `register_sections` (register_key), `register_task_sources` (register_key), `task_field_sources` (register_key), `template_definitions` (register_key), `template_parts` (register_key)
- **register_fields**: `register_column_locks` (register_key,field_code)
- **register_records**: `hlc_pr_links` (hlc_record_id), `register_level_actors` (record_id), `register_level_voters` (record_id), `register_record_locks` (record_id), `register_records` (supersedes_id), `register_steps` (record_id), `team_scope_checks` (record_id)
- **roles**: `delegations` (target_role_id), `field_permissions` (role_id), `role_aliases` (role_id), `role_default_modules` (role_id), `role_default_regions` (role_id), `user_role_assignments` (role_id)
- **saved_views**: `saved_view_region_targets` (view_id), `saved_view_targets` (view_id), `saved_view_versions` (view_id)
- **site_drafts**: `import_batch_rows` (site_draft_id)
- **sites**: `acquisition_candidates` (site_id,region_id), `admin_overrides` (site_id), `as_built_records` (site_id,region_id), `baseline_entries` (region_id,site_id), `change_requests` (region_id,site_id), `daily_plan_rows` (site_id), `document_site_overrides` (site_id), `document_slots` (site_id,region_id), `gecol_records` (region_id,site_id), `hlc_records` (site_id,region_id), `issues` (region_id,site_id), `library_generated_docs` (region_id,site_id), `permit_records` (site_id,region_id), `procurement_records` (region_id,site_id), `quality_inspections` (site_id,region_id), `readiness_handover` (site_id,region_id), `register_records` (site_id,region_id), `rf_design_records` (site_id,region_id), `site_drafts` (site_id), `site_gate_events` (site_id), `site_gate_state` (site_id), `site_scope_exceptions` (site_id), `site_snapshots` (site_id), `site_workflow_migrations` (site_id), `snags` (region_id,site_id), `task_delay_periods` (site_id), `task_instances` (site_id,region_id), `warehouse_serials` (site_id,region_id), `warehouse_site_qty` (region_id,site_id), `watches` (site_id), `wh_movements` (site_id,region_id)
- **sla_rule_sets**: `sla_rule_set_items` (set_id), `sla_rules` (rule_set_id)
- **sla_rules**: `task_instances` (sla_rule_id)
- **snag_types**: `document_type_placements` (snag_type_id), `snags` (snag_type_id)
- **snags**: `snag_level_voters` (snag_id), `snag_photos` (snag_id)
- **staff_registry_visibility_fields**: `staff_registry_visibility_entries` (field)
- **stage_definitions**: `matrix_cells` (stage_id), `task_definitions` (workflow_id,stage_id)
- **task_definitions**: `document_type_placements` (task_def_id), `matrix_cells` (task_def_id), `sla_rule_set_items` (task_def_id), `sla_rules` (task_def_id), `task_instances` (task_def_id), `task_predecessors` (predecessor_id), `task_predecessors` (task_def_id)
- **task_instances**: `admin_overrides` (task_id), `comments` (task_id,region_id), `document_slots` (task_id), `document_task_snapshots` (task_id), `library_generated_docs` (task_id), `register_records` (task_id), `snags` (task_id), `task_cover_decisions` (task_id), `task_checklist_items` (task_id), `task_delay_periods` (task_id), `task_level_actors` (task_id), `task_level_voters` (task_id), `workflow_steps` (task_id)
- **team_scope_match_scopes**: `team_scope_match` (scope), `team_scope_match_groups` (scope)
- **team_specializations**: `external_team_specializations` (code)
- **template_definitions**: `template_parts` (template_id), `template_versions` (template_def_id)
- **template_versions**: `import_batches` (template_version_id)
- **user_role_assignments**: `user_role_assignment_modules` (assignment_id), `user_role_assignment_profiles` (assignment_id), `user_role_assignment_regions` (assignment_id)
- **users**: `absences` (recorded_by), `absences` (user_id), `admin_overrides` (acted_by), `admin_overrides` (reverted_by), `announcement_recipients` (user_id), `announcements` (created_by), `auth_pending` (user_id), `contractor_rules` (updated_by), `daily_plan_rows` (assignee_user_id), `daily_plan_rows` (updated_by), `daily_plans` (created_by), `daily_plans` (locked_by), `daily_plans` (unlocked_by), `daily_plans` (updated_by), `data_reset_requests` (approved_by), `data_reset_requests` (cancelled_by), `data_reset_requests` (requested_by), `data_reset_requests` (run_by), `delegations` (from_user_id), `delegations` (target_user_id), `dlp_versions` (changed_by), `document_grid_views` (user_id), `email_change_requests` (decided_by), `email_change_requests` (user_id), `external_teams` (lead_user_id), `group_members` (user_id), `hrf_stage_marks` (actor_id), `import_batch_jobs` (actor_id), `import_batches` (historical_marked_by), `import_uploads` (actor_id), `library_form_templates` (approved_by), `library_form_templates` (created_by), `library_form_templates` (retired_by), `library_generated_docs` (generated_by), `library_generated_docs` (voided_by), `local_credentials` (set_by), `local_credentials` (user_id), `master_reconciliation_diffs` (resolved_by), `master_reconciliation_runs` (applied_by), `master_reconciliation_runs` (created_by), `me_admin_requests` (user_id), `message_participants` (user_id), `message_threads` (created_by), `messages` (author_id), `mi_apply_jobs` (actor_id), `phone_change_requests` (decided_by), `phone_change_requests` (user_id), `ps_manual_plans` (entered_by), `ps_manual_values` (entered_by), `saved_view_versions` (changed_by), `saved_views` (created_by), `saved_views` (deactivated_by), `saved_views` (owner_id), `saved_views` (updated_by), `site_drafts` (created_by), `site_drafts` (decided_by), `site_drafts` (submitted_by), `site_workflow_migrations` (migrated_by), `sites` (workflow_locks_changed_by), `snag_level_voters` (user_id), `snags` (approved_by), `snags` (fixed_by), `snags` (found_by), `staff_registry` (updated_by), `staff_registry_visibility_state` (updated_by), `status_updates` (author_id), `task_delay_periods` (created_by), `task_delay_periods` (decided_by), `task_delay_periods` (voided_by), `task_instances` (admin_approved_by), `team_scope_match_meta` (updated_by), `user_drafts` (user_id), `user_invitations` (accepted_user_id), `user_invitations` (invited_by), `user_invitations` (manager_id), `user_invitations` (revoked_by), `user_invitations` (sent_by), `user_mfa_exemptions` (granted_by), `user_mfa_exemptions` (revoked_by), `user_mfa_exemptions` (user_id), `user_recovery_codes` (user_id), `user_role_assignments` (assigned_by), `user_role_assignments` (user_id), `user_sessions` (revoked_by), `user_sessions` (user_id), `user_totp` (set_by), `user_totp` (user_id), `users` (deleted_by), `users` (manager_id), `users` (purged_by), `watches` (user_id), `task_checklist_items` (created_by), `task_checklist_items` (done_by)
- **warehouse_items**: `as_built_items` (warehouse_item_id), `warehouse_item_need_rules` (item_id), `warehouse_serials` (item_id), `wh_movement_lines` (item_id)
- **weight_activities**: `weight_items` (activity_id)
- **weight_sets**: `progress_snapshots` (weight_set_id), `site_snapshots` (weight_set_id), `weight_activities` (weight_set_id)
- **wh_movements**: `wh_movement_lines` (movement_id)
- **work_calendars**: `holidays` (calendar_id), `sla_rule_set_items` (calendar_id), `sla_rules` (calendar_id)
- **workflow_definitions**: `phase_gate_rules` (workflow_id), `scenario_task_rules` (workflow_id), `site_workflow_migrations` (from_version_id), `site_workflow_migrations` (to_version_id), `sites` (workflow_version_id), `stage_definitions` (workflow_id), `task_definitions` (workflow_id), `workflow_streams` (workflow_id), `workflow_views` (workflow_id)
- **workflow_streams**: `stage_definitions` (workflow_id,stream_code)
- **workflow_views**: `workflow_view_members` (view_code,workflow_id)

Query:

```sql
SELECT cl.relname AS child, cf.relname AS parent, string_agg(a.attname, ',') AS columns
FROM pg_constraint k JOIN pg_class cl ON cl.oid = k.conrelid JOIN pg_class cf ON cf.oid = k.confrelid
JOIN pg_namespace n ON n.oid = cl.relnamespace JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = ANY (k.conkey)
WHERE k.contype = 'f' AND n.nspname = 'public' GROUP BY k.oid, cl.relname, cf.relname ORDER BY 2, 1;
**Plan-freeze variance by contractor (N-102, 0874).** `plan_freeze_report` derives each site's contractor from `procurement_records` + `external_parties` (the Site Master AJ "Contractor Name" rule: the party of the first active CW order) and adds a `contractors` aggregate plus `contractor_source`; no new table, endpoint or permission.

```
| SLA tasks, access permits, issues, snags, inspections, orders (PO value), contracts, penalty rate | Company score (K5, 0878) | computed on read, no stored factor; only the bounded adjustment and the settings are stored | settings `company_score_config` and the adjustment table, read through definer functions | derived |

**Project start checklist (0.15.660).** Settings > Data > Project start checklist (`GET /settings/start-checklist`, admin only) lists the standard set-up of a new project with its state read live from the calendar, holidays, SLA rule sets, published weights, mail kinds, alert rules, register links, `finance.budgets` and active users, and a link to each owning screen. Read only: no table, no grant, no write, no audit entry.
**Access guide (N-047).** No new table and no new link. It reads the existing `GET /assignments`, `GET /permission-profiles` and `GET /permissions/catalogue` and explains in words; it grants and saves nothing.
**Profile edit preview (N-049).** No new table and no new link. It reads `assignment_count` from the existing profile list and only gates the save button of the same editor; the saved body is unchanged.

**Map pin clustering (dashboard item 11).** `components/TileMap.tsx` groups the marks of `GET /dashboard/site-map` by screen cell below zoom 12 (`lib/tileMapCluster.ts`) and draws the colour legend of the existing map categories. Browser only; no table, endpoint or setting.
**Treemap and funnel cards (0802, dashboard item 8).** `sites_treemap` and `pipeline_funnel` are dashboard cards registered in `dashboard_settings_catalogue()`. They read `regions.items[].by_overall_status` and `headline.milestones[]` of `GET /dashboard`; no table, endpoint or permission is added.

**Comment threads (0833, N-062).** `comments.parent_id` links a reply to its first comment in the same table (one level, same record; a reply to a reply is refused). `comments.cell_key` names the field a comment is about (`actual_date`, `due_date` on tasks; the register columns). Both are read by `GET` comment lists of tasks and registers. The switch is the setting `comments.threads`.
Access views: the user page reads `effective-access` from assignments, profile grants and delegations (never stored); the profiles page reads the modules without a View profile (N-040, N-045).
**Hardcoded values in Settings (0849, N-070).** `ui.features` gains `polling`, `records`, `charts` and `data_hub.change_days` (validated in `ui_features_validate`); `calc_setting(calendar.tentative_reminder_days)` feeds the daily tentative-holiday reminder; `SiteStatus` and `AbsenceKind` are critical lists guarded by `fixed_codes_list_guard()` (labels, order and colour editable; codes fixed). The web reads them through `usePollMs`, `useChartTones` and `useFixedListCodes`, with the old constants as the fallback until the settings load.
**"My day" strip (0850, N-076).** `GET /me/day` returns the four strip counts with the callers rights and region scope (the My Work rule, the Approvals inbox scope, the followed_change notifications); a module the caller cannot use counts as 0. `ui.features` gains `my_day {enabled, change_days}`. Browser reads it through `useMyDay` (`components/MyDayStrip.tsx` on My Work).
**Material gate log (0851, N-101).** `wh_gate_log` holds one row per gate pass of a posted, site-scoped `wh_movements` document (movement_id ON DELETE CASCADE; site_id, region_id carried from the movement). Writes only through `wh_gate_log_add` (warehouse create grant of the movement's region, audited `warehouse_gate_log`); reads under the same region rule as the movements. The demand view (`GET /warehouse/demand`) is computed on read from `wh_site_need_lines()` over the sites with open planned tasks; nothing is stored for it.
**Row keys and peek (N-071).** `components/RowActions.tsx` adds Enter, X, E, N and Space on a focused grid row and a hover/Space peek card (`rowPeek` in `lib/rowNav.ts`). It only clicks controls the row already has, so permissions do not change. It is gated by the per-device switch `peek_keys` in `lib/uiExtras.ts` (Settings, interface extras); J / K and the context menu are untouched. No API, no migration. Spec `docs/spec/row-keys-peek.md`.

Access requests: `access_requests` rows are written and read only by three database doors; the decision is recorded after the grant is made through the profile PUT; the requester and the System Admins are told through `notifications` (N-045 option B).
**Table sort and pin options (N-083).** The Site Master grid (`SiteMasterGrid.tsx`, `lib/multiSort.ts`) gets Then-sort (up to four keys) in the column menu and pinned rows (`data-pinnable`, `data-pin-code`), and `RowActions.tsx` adds Pin / Unpin in the row menu and Arrow Up / Down row movement. The pins live in the open grid only. All of it sits behind the per-device switch `table_options` in `lib/uiExtras.ts`. No API, no migration. Spec `docs/spec/table-multisort-pin.md`.
**Related-record filters, recent filters and view folders (N-089).** `FilterCatalogService` (`views/filter-catalog.service.ts`) adds a "Related records" group of number fields for sites (counts over `register_records` by `site_id`, read inside the caller's row-level security). `SavedViews.tsx` keeps the last 6 filter states per screen in the browser and a folder name per view (`_folder` in the view's filters, `lib/viewFolders.ts`). The folder picker and recent list sit behind the per-device switch `filter_folders` in `lib/uiExtras.ts`. No migration, no contract change. Spec `docs/spec/filters-related-folders.md`.

**Activity heat calendar (0803, dashboard item 9).** `GET /dashboard/activity-calendar` counts `wh_movements` (kind receipt, status posted, by `posted_at`), `task_instances` (state approved, by `approved_date`) and `issues` (by `raised_date`) per day for 12 months. Regions: `dashboard.view` for approvals, intersected with `issues.view` and `warehouse.view` for the other two. The card `activity_calendar` is in `dashboard_settings_catalogue()`.
**Shared row padding (N-121).** `components/TableKit.tsx` `rowPad(density)` is the one place that maps density to row padding. `StandardTable`, `LogTable`, `Register`, `MyWork` and `Archive` already used it; `WideTable.tsx` and `DocumentsGrid.tsx` now do too (the documents grid reads the density from Settings > Display defaults). No setting, no API.

**Report builder (`/reports`).** No new relations; a report is a saved view (`register-<key>`) run through `POST /exports/master` (`view` block) or scheduled through `PUT /exports/schedules` (`spec.view`); the Data hub links to it. Export grant, regions and field rules are re-checked on every run.


**Typo-tolerant search (N-090, 0.15.865).** `GET /search` falls back to pg_trgm similarity (`SearchGroup.fuzzy`) when a group has no exact match; the indexes are the existing trigram GIN ones, no table or setting.


2026-11-28 (0.15.480, migration 0621): `plan_freezes` x `plan_freeze_rows` hold a named frozen copy of the approved baseline date of every active site's milestones (no foreign key to `sites`, so a later re-baseline never rewrites a freeze; the variance report joins `sites` and `task_instances` on read). Both tables are registered in the data reset plan as a sites delete. See `docs/customer/plan-baselines.md`.

2026-11-29 (0.15.871, migration 0871): no new relations; `_dscf` (the 0593 coefficient map) is now built once per transaction and key and shared by the dash_core calls in it.
2026-11-29 (0.15.879, migration 0879): no new relations; `_dscf` is derived from `_dic` (the request's own applicability aggregation) instead of a separate pass, and the memoization is gone because the map is now scope-local.
**Sparklines (0.15.804, dashboard item 10).** `GET /dashboard/sparklines` reads `progress_snapshots` (`actual_pct`, last 12 snapshot days per series; whole project only for a caller with every region). Drawn by `pages/dashboardSpark.tsx` next to the project progress number and in each region row. No table or migration.
**Assignment templates (N-046 part 2, web only).** No table, no migration: a template is the caller's own saved view of the screen key `assignment-templates` (`filters` = the bundle: roles, level, team, regions, modules, profile, relative `valid_days`), stored by the existing saved-views store (owner-only, versioned, audited, deactivated not deleted). Applying a template only fills the assign dialog; the assign call and its checks are unchanged.
**Executive weekly pack (0861, item 7).** No new table. `export_schedules.spec` may carry `pack` ('weekly') and `format` ('xlsx' or 'pdf'), alone. Reads `dashboard`, project snapshots, `risk_matrix` and `wh_stock_summary` with the caller's rights.
**CW warehouse forms (0712, contract 0.15.712).** No new table and no new link. `lib_form_context` reads the site's delivery and return movements (`wh_movements`, `wh_movement_lines`), its open snags (`snags`) and the signatories of the trigger task's matrix; the guards (`open_snags`, issued PAC, DLP expiry) read the same rows. The generated copy is kept by the Library and never marks the task document slot uploaded.

2026-11-29 (0.15.904, no migration): `GET /entities/{kind}/{id}/related` reads existing links only. site: register_records.site_id, task_instances.site_id, snags.site_id, document_slots.site_id, wh_movements.site_id. company (external_parties): task_instances.external_party_id, snags.responsible_party_id, register fields of type external_team or supplier_party_id. task: register_records.task_id, snags.task_id, document_slots.task_id. snag: its task and its register record (register_entity_id). document: its task. warehouse_item: wh_movement_lines.item_id to wh_movements.

**Route planner (0863, N-081).** No table. `ui.features` section `map` gains the optional text `route_link_url`. The route itself is browser only and is never stored.
**Record-event webhooks (0860).** `register_records` (trigger `z_outbound_record`) to `outbound_deliveries` through `outbound_destinations` (`events`, new `registers` text[] of `register_definitions.register_key`, empty means all). Payload holds ids, the register key, the time and a link path only. Signing, retry and log are the existing D8 ones.
**SPI/CPI reading (DB-B).** Display only: no table, no endpoint. `lib/indexReading.ts`, `pages/dashboardIndexReading.tsx`. Same SPI value as before (Project Status progress vs plan index).

**SPI/CPI wording (DB-B2).** Setting `dashboard.index_texts` (migration 1051, `GET/PUT /settings/dashboard/index-texts`, admin.settings edit, reason, If-Match, audit). Read by `IndexReading` for every SPI/CPI value; the RAG colours still come from `dashboard.progress_rag`. No new table.

**CPI reading in the Finance hub (DB-B3).** Display only: the CPI column of the budget table uses `IndexReading` (compact) with the DB-B2 edges and wording. No table, no endpoint.

**CPI dashboard card (DB-B4).** Card code `ops_cpi` (migration 1052, catalogue patch). Reads `GET /finance-hub/budget` (site lines: earned value over actual cost) with the same reader rule; drawn by `IndexReading`. No table, no endpoint.

**Budget actual cost with advances (DB-F1).** `finance-budget.service.ts` adds, per site line, the net of approved advances (`financial_advances`: disbursed minus settlement returns) to the invoices; fields `invoiced`, `advances`, `advances_included`. Reader rule: needs the Advances register view. No table, no migration.

**Earned value from the weight tree (DB-F2).** `finance-budget.service.ts` reads the site progress from `dash_project_status` grouped by site (the Project Status weights), replacing the task share. Follows the caller's dashboard rights; no table, no migration.

**Contract value (DB-F3).** Migration 1053: Contractors register fields `contract_value` / `contract_currency` (list `Currency`), columns `external_party_contracts.amount/currency` copied by `p4b_contractors_on_approved`; shown on the budget party lines (`finance-budget.service.ts`). Reference only, not added to the actual cost.

**Committed cost (DB-F4).** Migration 1054: Procurement register fields `po_value` / `po_currency` (list Currency). `GET /finance-hub/budget` lines show `committed` from approved, current, not Cancelled orders by site and by `external_party_id`; same reader rule as advances (Procurement view regions). Derived, nothing stored beyond the two fields.

**Equipment cost (DB-F5).** Migration 1055: `tools_equipment.purchase_cost/purchase_currency/purchase_date`; `invoices.equipment_id` declared in `register_links` (picker, Related records both sides, orphans). `GET /finance-hub/budget` `equipment[]` = purchase cost + linked invoices. Reader: Tools and equipment view regions + Invoices regions.

**Budget category (DB-F6).** Migration 1056: list `BudgetCategory` (Settings > Lists); `finance.budgets` lines take an optional `category` (validated against the list in `admin_set_finance_budgets`). Budget report: `category` per line and `by_category`. Same rules as the budgets setting.

**Labor cost (DB-F7).** Migration 1840: setting `finance.rates` (role code -> hourly, active; Settings > Finance hub) and `time_cost_by_site()` = hours of `time_entries` (1452, ENG-12) x rate of the primary role, per site, totals only, bounded by the Invoices view regions. Budget report `labor_*`. Not added to actual cost. One extra SELECT policy on `time_entries` for the definer role only.

**Finance per order (FINAL-H1).** Contract 0.15.1066, no migration. `GET /finance-hub/orders` joins Procurement orders (`po_value`) with the Contract Quantities lines, invoices (`procurement_record_id`, not Cancelled) and approved advances (`procurement_record_id`, net of returns). Each column follows the region rule of its own register; the Finance controls card shows it. Read only.
**Warehouse materials flow (FINAL-H4).** Contract 0.15.1414, no migration. `GET /warehouse/materials-flow` joins posted `wh_movements` (receipt, issue, return) per item with the Contract Quantities lines (`warehouse_item_id`) and, when installed, the Site Material Reconciliation register (`installed_qty`). Flow tab of the Warehouse screen. Read only.


**Search over scanned files (N-090).** The exact and the typo-tolerant document-content match both read `document_texts` rows with status `done` or `ocr`. The OCR itself is the `documents.ocr` job (setting off by default); search only reads its text, region and module rules unchanged.

**Phone layout (0946, UX-5).** No new table and no new link: the section `field_first` {tab_bar, pull_refresh, one_hand} of the setting `ui.features` switches the shell's phone layout; the tabs come from the menu the person already has and the refresh reuses the reads of the page.
**Entity aliases (0930, DI-1).** `entity_aliases` (kind `site`, `contractor` or `user`, the name after `alias_norm`, the target record id) sits beside `region_aliases` and `role_aliases` and uses the same endpoint, screen, right and audit. It points at `sites`, `external_parties` or `users` by id (no foreign key: those records are hidden, never deleted). `entity_alias_resolve(kind, text)` answers `mapped` or `unknown`; an inactive alias never resolves. Nothing reads it yet except that function; the match engine (DI-2) is the first caller.

**Match engine (0931, DI-2).** `data_match` reads `sites` (code, owner id, name, Arabic name), `external_parties` (name), `users` (email, employee id, display name) and `entity_aliases` (0930), all through the definer, so it sees what row security hides and is not granted to the application role. `data_match_test` is its one API door (templates edit for all regions). Thresholds: the setting `imports.match`. The answer is a label; no table is written.

**Review queue (1629, DI-3).** `intake_staged` (kind, the written name and its `alias_norm`, the engine candidates as json, `preselected`, status pending, accepted, rejected or conflict, who decided and when) is filled by `intake_stage` through `data_match` (0931). Accepting calls `imp_entity_alias_save` (0930), so the only record it changes is `entity_aliases`; `target_id` of a decided row names the record chosen, no foreign key (a reset may remove the record, the row stays as history). Only the definer functions write it, only for `templates` edit for all regions.
**Dashboard alerts strip (0.15.1070, FINAL-D3).** `GET /dashboard/alerts-strip` reads the setting `expiry.radar` with `register_records` (approved, current, region-scoped by the register view), `job_runs` through `log_job_runs_read` and `register_link_orphans_json` (both System Admin only). Read only; no table, setting or grant of its own. It reuses the rules of `expiry_radar_notify` (0360) and links to the register, the job log and the alert settings.

**Alerts strip team safety certificates (1239, 0.15.1239).** `dash_strip_team_certs()` (definer) counts `external_teams.safety_cert_expiry` with `contractor_rules.safety_cert_lead_days`, the same rule as `contractors_daily_alerts`, for a caller with the Contractors view (regional callers by the team's Contractors record). Feeds `AlertsStrip.team_certs`; read only, no table or setting.
**Automatic snag from a failed result (1368, 0.15.1368, FINAL-T4).** `alert_rules.params.auto_snag` on a `result_failed` rule is read by `alert_rules_run`, which calls `alert_auto_snag(rule, record)` (definer, as `qc_raise_snag` 0056): one `snags` row per rule and record (memory: `alert_rule_fires` kind `autosnag`), `raised_by` and `found_by` = `system_user_id()`, audit `snag_raise` with actor System and reason `automatic, rule <code>`, entry-level notice through `qc_notify_level`. The System actor is one `users` row in the purged tombstone shape of 0089 (disabled, deleted, purged, no identifier, credential, role, group or delegation), so every list that hides deleted users hides it, and a purged user cannot be restored. No table, endpoint, grant or permission.


**Warehouse item expiry (1367, 0.15.1367, FINAL-T4).** `warehouse_items.expiry_date` (optional) is written by `admin_save_warehouse_item` and read by `expiry_radar_notify` (0360) through the setting entry `expiry.radar` > `warehouse` (field `expiry_date`, 30, 14 and 7 days). The notice goes to the holders of the Matrix row of the `warehouse` register in each region (`reg_cell_row`, `reg_eligible_cell`), active items only. No table, endpoint, grant or setting of its own. The alerts strip does not count warehouse items yet.
**Alerts strip on the Project Status manual items page (0.15.1371, FINAL-D3).** `DashboardAlertsStrip` and `GET /dashboard/alerts-strip` (0.15.1070) are rendered on the Project Status manual items page (`/dashboard/manual-items`), the page behind the Project Status section. No API, schema, migration, setting or permission change. Spec `docs/spec/alerts-strip-project-status.md`.
**Dashboard number format (Settings > Screens > Dashboard, migration 1071).** No table or column. `ui.features.dash_number_format` {`grouping`, `arabic_digits`} is display only. `dashFormat.ts` is read by `dashboardBits` (`num`, `pct`), `dashboardFinance`, `dashboardScurve` and the phase, weight and health figures of `Dashboard.tsx`.

**Dashboard hub tiles (1235, FINAL-D1).** The card `hub_cards` reads only the answer of `GET /dashboard/ops` (approvals waiting, warehouse documents waiting, NCRs, snags and first time acceptance, stop work orders and expired permits, contractors with late snags, open advances). No new query, table or grant: a tile shows only when `available` is true for the caller, so the card never widens what a person sees. Each tile links to its hub.
**Dashboard skeleton (FINAL-D5, part).** Display only: the dashboard page shows a skeleton until the first `GET /dashboard` answer. No data, endpoint or permission link.

**Map empty state (SUP-15).** Display only: the site map component shows a status line when no site of `GET /dashboard/site-map` has coordinates. No data, endpoint or permission link.
**Schedules (Settings > Data > Schedules, migration 2772).** No table. The setting `jobs.hours` (table `settings`, audit `job_hours_update`) is read by `jobHour()` in `apps/api/src/schedules` (30 s cache, defaults are the former hours) in jobs.service (daily), storage-jobs.service (purge, rescan) and integrity.service; a change sets the timers again at once. `POST /settings/schedules/run-now` writes the audit row `job_run_now` through `admin_audit_job_run_now`, then calls the same function the timer calls. Reuses `job_registry` (read-only here) and `job_runs`.
**Files and exports limits (Settings > Data > Files and exports limits, migration 2771).** No table. The setting `files.limits` (table `settings`, audit `file_limits_update`) is read by `fileLimit()` in `apps/api/src/file-limits` (30 s cache, defaults are the former code values) in company-records (file size), media-export (items), logs (online minutes) and finance-controls (rows). Two definer functions, EXECUTE to `pmis_app`. Separate from `ops.limits` (Security).
**Dashboard empty state (Settings > Screens > Dashboard, migration 1072).** No table or column. `ui.features.dash_empty_state` {`na_label`, `empty_actions`} is display only. `na()` replaces the dash in `dashboardBits`, `dashboardPsTable`, `dashboardScurve` and `Dashboard.tsx`; the zero-sites state of the dashboard offers Clear filters when filters are active.
| Snags, inspections, orders, SLA tasks, access permits, issue delay days | Company score custom factors (K8, 1180) | measure of a closed list, computed on read | setting `company_score_custom` through definer functions | derived |
| Company score (K5) as computed at month end | Company score history (K7, 1181) | frozen once per company and month, append only | `company_score_history` through definer functions | derived (frozen) |

**Dashboard default filter (Settings > Screens > Dashboard, migration 1073).** No table or column. `ui.features.dash_default_filter` {`enabled`, `banner`} is display only. The saved filter is a view choice of the browser (like the personal card layout) and the dashboard endpoints still apply the person's row security to it.
**Dashboard card width and no-access line (1290, DB-R, DB-N).** `dash_user_layouts.half` sits beside `card_order` and `hidden` (0717), with the same row level security, version check and Reset; `dash_my_layout_save` gets a form with `half` and `dash_my_layouts()` returns it. Card codes come from the same catalogue as the F20 layout and the personal widgets. No-access is display only: it reads the `available` flags the dashboard already returns and adds nothing to who can read what.
**Progress curve source (1190).** Setting `dashboard.curve_source` (`curve_source_json`, `admin_save_curve_source`) decides what the progress curve card reads. `tasks` runs `dash_project_status` once per week with `pmis.dash_no_manual` on, which makes `dash_build_wi` give weight 0 to a central item not measured from tasks (so `ps_manual_values` and `ps_manual_plans` stay an override in Project Status only). Nothing is stored; `project_status_snapshots` are untouched.

**Dashboard Compare with (Settings > Screens > Dashboard, migration 1074).** No table or column. `ui.features.dash_compare_all` {`all_cards`, `remember`} is display only. The chips read the earlier dashboard response that N-066 already requests; no new endpoint.
**Dashboard Compare with, the left-out places (DB-P10b, spec only, 2026-12-01).** No code yet. Tables and lists read the earlier `GET /dashboard` response that DB-P10 already fetches; the map header reads its `headline`; the finance and ops cards would read `GET /dashboard/ops` with an optional `ref_date` rebuilt from the approved versions in `register_records`. Same option `dash_compare_all` > `all_cards`, off by default. See `docs/spec/dashboard-compare-all-places.md`.
**Dashboard calculation reads partial credit once (1360).** No table, column, grant or setting. The function text of the callers of `progress_partial_credit()` (today `dash_build_items`) is patched so the call is a scalar sub-select; `dash_overview` and every reader of it (`GET /dashboard`, export, snapshots, project status) give the same figures. The setting `progress.partial_credit` and its Settings page are unchanged.

**Dashboard keyboard and still page (Settings > Screens > Dashboard, migration 1075).** No table or column. `ui.features.dash_keyboard` {`card_keys`, `still`} is display only. It reuses the reduced-motion rule of styles/motion.css and `motionReduced()` (EChart), and the J / K keys of the shortcuts help.

**Default warranty months (Settings > Registers > Contractors, migration 1366).** No table or column: the setting `warranty.default_months` (rows of contractor, scope, months). Scope = a flag of `scope_flags` (1093) evaluated by `site_flag()`; contractor = a record of the Contractors register (the `contractor_record_id` link of `warranty_dlp`). Read by `warranty_default_months_for()` (invoker rights) to prefill Months on a new `warranty_dlp` record in RegisterDrawer. Written by `admin_save_warranty_default_months()` with reason, If-Match and audit. No effect on `expiry.radar`, permissions or stored records.
**Dashboard print and export (Settings > Screens > Dashboard, migration 1076).** No table or column, no new endpoint. `ui.features.dash_print` {`filter_header`, `card_csv`} is display only. The whole-page Print and the whole-dashboard Export keep their rules (export right, download gate); the one-card CSV is the data already on the screen.
**Dashboard default card width and headings (Settings > Dashboard, migration 1365).** No table or column: the tab JSON in `settings` (`dashboard_settings_json`) gains optional `half` and `sections`. Validated in `admin_save_dashboard_settings` with the order/hidden rules. Read by `effectiveLayout` (dashboardLayout.ts) with the personal layout of 1290 on top and Reset returning to it. Rights and audit unchanged.
**On-Air board of the regions (N-115, no migration).** Read only. `GET /dashboard/on-air-board` reads the MS6 task approvals of the sites in the caller's scope (the same rows the monthly counter reads); nothing is written and nothing runs on a timer.


**Dashboard screen settings (Settings > Screens > Dashboard).** No table, column or endpoint. It reads `GET /settings/ui-features` and resets six sections with `PUT /settings/ui-features` (the existing audited save). The browser reset touches only `dash.*` local keys.


**Save warnings (1626, L7).** While an order (Procurement or Dismantle) is typed, the form shows the conflicts it would meet later (`GET /registers/{key}/save-warnings`, `register_save_warnings()`): team not allowed for the scope, no active contract for the scope on the order date, an expired permit on the site. They reuse the rules of the save and the gates, are read only and never block. Spec: `docs/specs/l7-save-warnings.md`.

