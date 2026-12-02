# U-18: retire the legacy typed register tables

Source: unification proposal U-18 (unification-opportunities-2026-12-02). Audit first, then the drops; every drop keeps the data reset, the relations map and the site-merge lists in step. Migrations from the 3991-3994/3996+ range.

## The model today

Every typed table is a PROJECTION of the register engine, not a store of its own:
- `reg_apply` (018, patched by 024/041) writes an approved `register_records` row into its typed table (`register_record_id` + `record_version` keep the link).
- The p4a change-control feeds (061) do the same for `acquisition_candidates`, `readiness_handover`, `as_built_records` (and set site fields from them).
- No API code INSERTs into any of the 13 tables. The only writers are the two projection paths above.
- `meetings`/`meeting_actions` have NO writer at all (write-dead): meeting data lives in `register_records` key `meetings`; the old text is converted per record through `GET/POST /registers/meetings/records/{id}/legacy-conversion`.

## Per-table audit (2026-12-03, against main)

| table | prisma model | writers | live readers | disposition |
|---|---|---|---|---|
| rf_design_records | RfDesignRecord | reg_apply 'rf_design' | none (0 API, 0 web, 0 SQL functions) | DROP in PR 1 |
| acquisition_candidates | AcquisitionCandidate | p4a_feed_acquisition (061), reg_apply 'acquisition' | p4a_feed_acquisition self-read (sites.contract_signoff_date), 822 preview (guarded) | repoint feed to register_records, DROP in PR 1 |
| meetings | Meeting | none (write-dead) | search.service.ts (2 queries), dashboard-ops (open actions) | repoint 3 queries, DROP in PR 1 |
| meeting_actions | MeetingAction | none (write-dead) | dashboard-ops (open actions join) | repoint, DROP in PR 1 |
| as_built_records | AsBuiltRecord | p4a feed (061) | dashboard-extras.service.ts (1 join) | repoint 1 query, DROP in PR 1 |
| readiness_handover | ReadinessHandover | p4a_feed_readiness (061), reg_apply 'readiness_handover' (024) | 120_master_sources, 132_site360_column_admin (Site Master/Site360) | repoint 2 SQL readers, DROP in PR 1 |
| quality_inspections | QualityInspection | reg_apply 'quality' | dashboard-ops (2), contractor-performance (1) | repoint 3 queries, DROP in PR 1 |
| procurement_records | ProcurementRecord | reg_apply 'procurement' (018/041) | dashboard-ops (1), contractor-performance (1), company-score (2) | repoint 4 queries, DROP in PR 1 |
| gecol_records | GecolRecord | reg_apply 'gecol' | dashboard-ops (2) | repoint, DROP in PR 1 |
| hlc_records | HlcRecord | reg_apply 'hlc' (018/041) | dashboard-ops (3) | repoint, DROP in PR 1 |
| permit_records | PermitRecord | reg_apply 'permits_hse' | dashboard-ops (4), company-score (1) | repoint 5 queries, DROP in PR 1 |
| issues | Issue | reg_apply 'issues' | 32 API files (dashboard, issue-stopped, search, templates, master-import, weekly-pack, p4c, registers, me), SQL functions (site360 x4, 118, 120, 132, 145, 148, 150, 883) | PR 2 after the deep read |
| risks | Risk | reg_apply 'risks' | 15 API files + SQL functions | PR 2 after the deep read |

The web app has NO direct coupling to any legacy table: the hits are register-key strings (routes like `/registers/quality_inspections`) and mock source labels.

## What each drop must do (the checklist per table)

1. Repoint every live reader to `register_records` (the register key's current approved row: `state = 'approved'`, latest `version`, data from `data`/`custom`).
2. Remove the projection branch from `reg_apply` (patch in place, anchor-checked) or the p4a feed body.
3. `site_merge_tables()` (822) and the merge grants: remove the table (the grants are already `to_regclass`-guarded; the merge executor must skip a missing table).
4. `data_reset_plan()` / `data_reset_core()` (145): remove the table from the plan rows and the delete list (patch in place).
5. Drop the table and its prisma model; regenerate nothing else (the schema is hand-managed; mirrors byte-identical).
6. Relations map and HANDOVER updated; changelog fragment.

## The no-loss guard (main's condition, 2026-12-03)

The drop migration first proves no row loses its projection. One definer-owned function `reg_projection_guard(p_table text, p_register_key text, p_link text)`:
- projection tables (link `register_record_id`): every row of `p_table` must have a non-null `register_record_id` whose `register_records` row exists with `register_key = p_register_key`; the count of rows must equal the count of linked rows.
- `meetings` (link `id`): every row must have `register_records` with `register_key = 'meetings'` and `entity_id = id`.
- `meeting_actions` (link `meeting_id`): every row's meeting must map to a `meetings` register row that carries `legacy_converted_at` (the per-record conversion went through); an unconverted meeting with actions aborts the migration loudly.
Any orphan: `RAISE EXCEPTION` naming the table and the orphan count; the whole migration rolls back. The function stays after the migration (small, definer-only). Test: an API test creates a scratch table with an orphan row and asserts the guard raises, plus asserts the happy path passes on a linked row (needs PostgreSQL, CI).

## PR 1 build plan (migration 3991, one file + byte-identical mirror)

Writers to remove, verified against the latest definitions:
- `reg_apply` (latest: 041): only 4 projection branches (procurement, gecol, hlc, permits_hse). Replace with the no-op shell (keep the function; `reg_complete*` calls it).
- `p4a_feed_rf` (latest: 071, NOT 061): remove the `rf_design_records` INSERT; keep the site identity UPDATE (it reads only `r.data` already).
- `p4a_feed_acquisition` (061): remove the `acquisition_candidates` INSERT; repoint the sign-off read to `SELECT max(p4a_date(x.data->>'contract_signoff_date')) FROM register_records x WHERE x.register_key='acquisition' AND x.site_id=r.site_id AND x.is_current AND x.state='approved' AND x.data->>'selected'='Yes'`; keep the sites.acquisition_date update.
- `p4a_feed_readiness` (061): pure projection, no side effects. Remove the dispatch arm and DROP the function.
- `p4a_feed_as_built` (061): pure projection. Remove the dispatch arm and DROP the function.
- Trigger `zz_p4a_feed`: DROP + recreate with WHEN register_key IN ('change_control','rf_design','acquisition','issues','risks').
- `quality_inspections`, `meetings`, `meeting_actions` have NO writer at all (write-dead; verified: no INSERT anywhere).

Readers to repoint:
- VIEW `site360_master_values` (latest: 132, security_invoker): the readiness branch becomes `FROM register_records rr JOIN sites s ON s.id=rr.site_id AND s.is_active` with `rr.register_key='readiness_handover' AND rr.state='approved' AND rr.is_current`; source id `rr.id`; `rh.obligations_closure_date` -> `site360_date(rr.data->>'obligations_closure_date')::text`. Same column list, CREATE OR REPLACE VIEW.
- API (raw SQL): dashboard-ops.service.ts (gecol 365/375, hlc 417/422/423, procurement 423, permit 477/484/490/508, quality 581/587, meeting_actions+meetings 741), dashboard-extras.service.ts (as_built 412), contractor-performance.service.ts (quality 126, procurement 129), company-score.service.ts (permit 76, procurement 111/114 incl. the information_schema po_value probe), search.service.ts (meetings, 2 queries using search_meeting_text over the meetings table -> register_records data->>'title').

Checklist mechanics:
- Guard `reg_projection_guard(p_table, p_register_key, p_mode)` modes: 'link' (register_record_id -> register_records.id, key match) for rf_design/acquisition/procurement/gecol/hlc/permit/readiness; 'entity' (id = entity_id, key match) for quality_inspections and meetings; 'as_built' (cw_record_id or te_record_id in register_records key as_built); 'meeting_actions' (parent meeting's register row exists AND has legacy_converted_at). RAISE on any orphan before any DDL. Function stays, pmis_definer-only.
- `site_merge_tables()` (822): remove the 10 PR-1 tables, keep issues/snags/change_requests etc. (CREATE OR REPLACE). The 822 grants/clash blocks are to_regclass-guarded, no change needed.
- `data_reset_plan()` + `data_reset_core()` (145): remove the 11 names from the plan rows (lines ~226-228) and the DELETE list (~479-490), patched in place with anchor check (1629 pattern).
- Drop order: meeting_actions, hlc_records, then the rest; no external FKs reference any of the 11 (verified). Drop the 13->11 prisma models (RfDesignRecord, AcquisitionCandidate, ProcurementRecord, GecolRecord, HlcRecord, PermitRecord, QualityInspection, ReadinessHandover, AsBuiltRecord, Meeting, MeetingAction); Issue/Risk stay for PR 2.
- API tests seed typed tables directly (meetings 11 files, readiness 9, procurement 9, permits 9, gecol 5, hlc 4): each must seed register_records instead, matching the repointed readers.
- Guard test: new API test file creates a scratch table with an orphan row, asserts reg_projection_guard raises; asserts pass on a linked row. Postgres-only, CI.

## Out of scope
`hlc_pr_links` and `hlc_legacy_migrations` (in the reset list but not among the 13 models), `snags` (U-17's subject), `vehicle_reservations` (U-19). Issues and risks stay until PR 2's deep read maps every reader to a register-records equivalent (the counts show live code, as the proposal warns).
