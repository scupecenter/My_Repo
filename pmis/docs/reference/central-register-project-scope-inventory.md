# Central register project-scope inventory (12312 / PLAN14-01)

One register, two perspectives: every central register below is read centrally under PMO
(all authorized projects) and inside a project filtered to that project, from the same
rows. There is no second register and no second ledger. The project door is
`AccessService.projects(module_key, action)` (tuple-bound per assignment, membership AND
scoped assignment, `all` = explicit delegated portfolio only), stamped transaction-local
as `app.project_ids` for RLS/definer readers.

## Surfaces wired for every row below (the shared Registers engine)

| Surface | Door |
|---|---|
| List + counts (total/filtered) | `RegistersService.listRecords` — `visibility(regions, projects(module,'view'))`, one filter for rows and both counts |
| Register catalogue counts | `RegistersService.list` — same visibility per register |
| Detail / direct link / versions / history / comments read | `rowFor(..., 'view')` — excluded project answers 404 |
| Export | pages `listRecords`, so export rows and totals equal the list baseline |
| Search (generic + own-group + linked + meetings) | `SearchService.registerReach` / `recordProjectReach` — per-register `(module,'view')` project clause, totals included |
| Create | `create` — `(module,'create')` scope against the new record's site project, 404 outside; site with no project = global |
| Update / new version / submit / legacy convert | `rowFor(..., 'edit')` |
| Approve / CAPA close | `rowFor(..., 'approve')` (review/reject ride on `view`; the database decides the holder) |
| Void | `rowFor(..., 'delete')` |
| Record lock / cancel snag | `rowFor(..., 'administer')` |
| Re-inspect / raise NCR | `rowFor(..., 'create')`, then the create door again |
| Claim / release / triage / transfer / add comment | `rowFor(..., 'view')` + the database holder door (holder, state, version decided again in `reg_*`) |
| Attachments (slot list, upload context, file list, download) | `DocumentsService.recordCtx` (`view`), `recordOwner` can-upload (`edit`), `registerScopeSql` (per-module `view` region AND project) |
| Notifications (list, unread count, change doors) | `NotificationsService.visible` — `notifications.project_id` filled at insert by trigger `notifications_project_scope` (task site / register-record site), backfilled in 12312; NULL = personal/global |
| Linked totals (procurement invoiced total) | invoices visibility with `(invoices,'view')` regions AND projects |
| Duplicate check + duplicate warnings (count, sites) | `duplicateCheck` / `attachDuplicateWarnings` — per-register `(module,'view')` project clause; an excluded project's duplicate contributes nothing |
| Pasted site search found/not-found | register project scope ANDed into the found scope; an excluded project's site is "not found" |
| NCR report (quality totals/rows) | `ncrReport` — `visibility(quality regions, quality projects)` |
| Linked issue/risk titles, related-records panel | own-register project clause / per-row module project filter, anchor included; counts exclude the excluded project |
| Snag photo download | quality regions AND quality project scope of the snag's site |
| Documents search (register-slot file names) | register-slot reach per register module (region AND project), not the sites grant alone |
| Master export register-owned values | per-register region AND project scope; excluded project's value stays empty |
| Notification with a project but no module | not personal: hidden except System Admin; NULL project_id alone is personal/global |

A record with no site, or a site with no project, is global and stays visible, exactly as
in `visibility()`. Refusals on an excluded project are 404, never a revealing 403.

## Row per central register

`module_key` is read from `register_definitions` at runtime (`definition()`); the value
shown is the seeded one where this carrier proves it, otherwise `def.module_key`.

| register_key | module_key | Carrier | Notes beyond the shared surfaces | Test |
|---|---|---|---|---|
| acceptance_tests | acceptance_tests | #1257 | approve blocked by open critical NCRs; snag follow-up/site refresh ride the same record door | assignment-project-scope |
| as_built | as_built | #1257 | — | assignment-project-scope |
| acquisition | acquisition | #1257 | — | assignment-project-scope |
| benefit_reviews | benefit_reviews | #1257 | — | assignment-project-scope |
| benefits_realization | benefits_realization | #1257 | — | assignment-project-scope |
| calendar_connectors | calendar_connectors | #1257 | — | assignment-project-scope |
| car_dispatcher | car_dispatcher | #1257 | — | assignment-project-scope |
| change_control | change_control | #1257 | triage surface (view + database holder) | assignment-project-scope |
| contract_boq | contract_boq | #1257 | — | assignment-project-scope |
| contractors | contractors | #1257 | global (not site-scoped); contractor companies list checks module view | assignment-project-scope |
| corrective_work_orders | corrective_work_orders | #1257 | work-order summary uses the same visibility | assignment-project-scope |
| daily_plan | daily_plan | #1257 | plan register; PMO reads authorized data only | assignment-project-scope |
| deliverables | deliverables | #1257 | — | assignment-project-scope |
| dismantle | dismantle | #1257 | project execution register (Site Hub); PMO reads authorized data only | assignment-project-scope |
| ehs_certificates | ehs_certificates | #1257 | — | assignment-project-scope |
| field_assignments | field_assignments | #4406 | site-scoped assignment/renewal separated from procurement (999641); booking/advance children link by assignment_record_id, readiness/MOB feed from here | assignment-project-scope |
| financial_advances | financial_advances | #1257 | Financial Advisor door also respects enforced project scope (12312) | assignment-project-scope |
| grid_power | grid_power | #1257 | contractor derived from procurement (derive_values, value only) | assignment-project-scope |
| optical_fiber | optical_fiber | #1257 | contractor derived from procurement; purchase-request coverage on the record | assignment-project-scope |
| hse_indicators | hse_indicators | #1257 | — | assignment-project-scope |
| incidents | incidents | #1257 | — | assignment-project-scope |
| invoices | invoices | #1257 | independent register; Financial Hub reads/links it, never a second ledger | assignment-project-scope |
| issues | issues | #1257 | triage surface (view + database holder) | assignment-project-scope |
| lessons_learned | lessons_learned | #1257 | — | assignment-project-scope |
| meetings | meetings | #1257 | legacy-text proposal read (view) / convert write (edit); meetings search project clause | assignment-project-scope |
| permit_to_work | permit_to_work | #1257 | — | assignment-project-scope |
| permits_hse | permits_hse | #1257 | transfer surface (view + database holder) | assignment-project-scope |
| permits_hse_acq | permits_hse_acq | #1257 | — | assignment-project-scope |
| permits_hse_om | permits_hse_om | #1257 | — | assignment-project-scope |
| permits_hse_te | permits_hse_te | #1257 | — | assignment-project-scope |
| ppe_issues | ppe_issues | #1257 | — | assignment-project-scope |
| procurement | procurement | #1257 | invoiced total from invoices under the invoices project door | assignment-project-scope |
| procurement_optical_fiber | procurement_optical_fiber | #1257 | — | assignment-project-scope |
| quality | quality | #1257 | re-inspect / raise NCR (create), CAPA close (approve), cancel snag (administer) | assignment-project-scope |
| quality_te | quality_te | #1257 | — | assignment-project-scope |
| readiness_handover | readiness | #1257 | approve blocked by open critical NCRs | assignment-project-scope |
| rf_design | rf_design | #1257 | — | assignment-project-scope |
| risks | risks | #1257 | derived risk score on read only | assignment-project-scope |
| site_creation | site_creation | #1257 | — | assignment-project-scope |
| site_daily_reports | site_daily_reports | #1257 | — | assignment-project-scope |
| sms_connectors | sms_connectors | #1257 | — | assignment-project-scope |
| staff_competencies | staff_competencies | #1257 | — | assignment-project-scope |
| tenders | tenders | #1257 | — | assignment-project-scope |
| tools_equipment | tools_equipment | #1257 | — | assignment-project-scope |
| warehouse | warehouse | #1257 | — | assignment-project-scope |
| warranty_dlp | warranty_dlp | #1257 | — | assignment-project-scope |

## Declared gaps / rules

- A register in `register_definitions` with no row above is a declared gap:
  `assignment-project-scope.test.ts` asserts every active `register_key` has a row here,
  so a new central register fails that test until its row (and door proof) is added.
- A register carried by another PR is proven by that carrier's head and test, never by
  assertion here; move its row's Carrier cell when that proof exists.
- Notification writers that point at neither a task nor a register record (no derivable
  project) stay NULL = personal/global by design; a writer that knows the project sets
  `project_id` explicitly at insert and the trigger keeps it.
