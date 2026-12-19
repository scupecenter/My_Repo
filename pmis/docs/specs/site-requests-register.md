# [DRAFT-SPEC] Site Requests register (renamed Permits & HSE), Create plan, wider plan columns

Status: built since this spec was written (checked against main 2026-12-04): `db/sql/825_site_requests_register.sql`. Original status: spec only in this draft PR; the build follows on this branch. Stacked on #684 (field trip request, 0817) - it merges first; this PR changes nothing of 0817 in place (migrations are immutable once applied); every adjustment rides new migrations (0825+).

## Agreed requirements
- 17:25 DECIDED: develop the Access/Permits register (permits_hse) into ONE renamed register for site requests: access, assignment letter, exploratory visit, and more types. A request opens a draft by type, from inside the register (dropdown of type, following fields open per type) or from the Plan Requests button; each responsible holder fills it per the Matrix.
- 17:26 DECIDED: nothing moves - vehicle stays in car_dispatcher, advance in financial_advances. Only the assignment letter (and exploratory visit / access requests) live in the renamed register. Linking is by field_trip_ref only. Escalation = notification up per the matrix.
- 17:27 DECIDED: site_id is always the reference; field_trip_ref only groups one trip's records under the site.
- 17:52 DECIDED: the register name is "Site Requests" (طلبات الموقع), final.
- Parent's four notes (confirmed by the owner): the letter type has no expiry; the expiry radar ignores non-permit types; plan eligibility counts only permit/access kinds; per-type approval path via rule if needed.
- 17:34/17:45/17:47/17:48 DECIDED (Create plan): a "Create plan" button auto-lists every site needing action: not closed, work in progress, completed-but-with-open-problems. A non-executed site reappears every day until a plan is executed for it or its problems are closed. Postpone records a reason/remark on the row only, never hides the site. Discipline (CW/TE) is a DEFAULT VIEW tied to the Matrix roles SITE_ENG_CW / SITE_ENG_TE (PM/admin/others see everything, switchable, a Settings option), never a permission. Scope and contractor are optional filters/pickers. The editor adds (in scope), removes, postpones with a reason.
- 17:48 (columns): an "add column" control with a dropdown of available fields; reuse the existing ColumnMenu + Settings > Daily Plan mechanisms.

## Design (to build)
### 1. The Site Requests register (0825)
- Relabel register_definitions: permits_hse name_en "Site Requests", name_ar "طلبات الموقع"; the register_key stays permits_hse (a key rename would break matrix cells, records and code refs for zero user value). Stream registers keep their names.
- New field `request_kind` (list catalogue SiteRequestKind, admin-editable: access_permit, assignment_letter, exploratory_visit). Existing permit records read as access_permit (default at read; no data migration needed beyond a backfill UPDATE of the current versions, additive).
- Per-type approval path via rule: register_definitions.rules gains `levels_by_kind` ({"access_permit": 2, "assignment_letter": 1, "exploratory_visit": 1}); fa_new_draft reads the override, default unchanged.
- The assignment letter MOVES here (0825 CREATE OR REPLACE of field_trip_request + field_trip_status + field_trip_letter_notify): the letter branch opens a Site Requests draft (kind assignment_letter, the engineer, the dates, field_trip_ref); the assignment_letter document slot opens on THAT record (site-scoped register: the normal slot sync works, no manual claim); the booking keeps only vehicle duty; the letter print template reads the new record. The booking-side slot code of 0817 is superseded (0817 is merged by then; the supersede happens by replacing the functions and the document type placement).
- Expiry: the letter kind records no valid_from/valid_to; expiry_radar_notify skips records whose request_kind is not access_permit (explicit guard on top of the natural no-date skip).
- Eligibility: the permit_missing precondition (door + plan) counts only records whose request_kind is access_permit (or legacy permits without a kind).
- Holders: the existing permits_hse Matrix rows decide who enters/approves letters and visits (configuration, no code); flag to the owner: assign PMO people to those rows in the Matrix if letters should route to the PMO.
- Register UX: inside the register, "new record" offers the type dropdown; fields open per type (register_fields sections per kind, in_list flags; the letter type shows engineer/dates/company, no expiry fields).

### 2. Create plan (0826)
- "Create plan" button on the Daily Plan page (defaults to tomorrow): a dialog listing every site of the region that needs action = NOT CLOSED sites (17:56/17:57, below) UNION the dated-work sites of today (existing dp_auto_sites arms). Each row shows WHY it is listed (open work / open problem / dated today).
- CLOSED, 17:56+17:57 (dynamic, never stored): a site is closed only while its workflow ran to its FINAL step done - the system derives this already: sites.overall_status = 'completed' is maintained by site_status_derive/site_status_refresh (0121/0122, 'completed' when the last milestone of the workflow, e.g. Preliminary Acceptance (PAC / الاستلام المبدئي), is done; cancelled sites are excluded) - AND the site has NO open problems. "Open problems" = public.snags of the site in a non-closed state ('open', 'fix_uploaded', 'in_review'; not cancelled). A completed site with a new open problem (e.g. a QC find) is OPEN again the moment the problem exists, and closed again when it closes - the rule is computed live from workflow state + open problems, exactly as decided.
- Plan type, 17:58 (approved 17:59): daily_plan_rows gains plan_type (dropdown from a new Lists catalogue PlanItemType - work, rectification/fix, QC, inspection, emergency, execution; the admin edits the list in Settings > Lists, allow_other = true) and plan_type_other (free text when the type is "other, write it"). No existing plan type/kind field exists (checked daily_plans + daily_plan_rows): this is the reuse of the Lists mechanism, not of a plan field.
- 17:45 rule: the list is recomputed at every open; a site disappears only when its work is executed or its problems close. Hiding in the dialog is per-plan only.
- Discipline default view: sites filtered by scope flags (CW: scope_tower_erection, scope_site_adaption, scope_grid_power, scope_optical_fiber; TE: scope_te_full, scope_te_ip_router_only) when the caller holds SITE_ENG_CW or SITE_ENG_TE; both roles, PM, admin, or neither role = all sites; switchable in the dialog; setting plan.discipline_view (on/off + mapping) in Settings > Daily Plan. Sites with no scope flags show in every view.
- Row extras (additive nullable daily_plan_rows columns): assignee engineer, executing company (picker from the contractors register / external_parties) - optional, per row.
- Postpone: a remark on the row with a reason (the existing reason/remark columns); never hides the site.

### 3. Wider plan columns (0826, no migration if only web)
- Widen the known plan columns (dp_site_auto + DP_COLUMNS + i18n): the remaining site attributes and the request status; the existing ColumnMenu offers them (the "add column" dropdown); Settings > Daily Plan columns editor lists them too.

### Settings added (standing rule 17:53: every setting lands in the most suitable EXISTING section; no tab sprawl)
- Settings > My Work > Daily Plan (existing): plan.discipline_view (toggle + scope-flag mapping), the new columns in the existing columns editor, postpone/reason defaults if needed.
- Settings > Lists (existing): the SiteRequestKind and PlanItemType catalogues.
- Register rules (existing register configuration surface): levels_by_kind.
- trip.settings (0817) stays where it is; its editor fields join Settings > Daily Plan rather than a new tab.
- Quick-access links (the Card-aside pattern) on the Plan page, the Requests section and the Site Requests register point at those existing sections. Options plentiful, sections tidy.

## Rules
Reuse existing mechanisms; no AI; no external BI; additive migrations only, 0817 untouched once merged; no permission widening (visibility is not permission); EN/AR; API + web tests; relations-map rows; openapi history entry; Docs line + Arabic changelog in the PR body; CHANGELOG.md and HANDOVER.md untouched; numbers re-scanned against main + open PRs right before each push (first claim: 0825/0826, 0.15.805).

## Open flags for the owner
- Letter/visit holders: the permits_hse Matrix rows decide today; assign PMO people there if letters route to the PMO.
- "Closed" site: RESOLVED 17:56/17:57 - closed = overall_status 'completed' (the workflow's final step done, maintained by the system) AND no open problems; computed live, so a completed site with a new problem is open again automatically. Sites with no-scope-flag show in every discipline view (17:48, his to confirm).
