# U-18 PR 2: retire the issues and risks projection tables

Stacks on PR 1 (#2140, migration 3991) and finishes U-18: the last two typed projection tables, `issues` and `risks`, are dropped. Migration 3992 (+ byte-identical mirror). Same contract as 3991: ON HOLD for merge with it, no data is lost, rollback is a restore from a pre-migration backup.

## Deep-read findings (2026-12-04, against the PR-1 branch head)

- Writers: `p4a_feed_issue_risk(uuid)` (0062) is the only writer (trigger `zz_p4a_feed`, arms in `p4a_feed_on_approved`). `reg_apply` has NO issues/risks branch; the 0003 `risks_global_xor_region` check and the RLS policies drop with the tables; the `b_reg_issue_no` trigger lives on `register_records` and stays. `delay_days` was never fed (always NULL): nothing carries it over.
- SQL readers (live text): ONE issue branch (GA:GE) in `site360_master_values` (3991 text); `field_table` ('issue'/'risk'); `site_merge_tables` ('issues'); `data_reset_plan` / `data_reset_core` lists; AND two the original audit missed: the `reg_clean_cell` issue/risk existence arms and `meeting_action_followup()` (0883, never re-patched). `issue_risk_options` / `risk_realised_issues` (0322) and `issues_weekly_trend` (0869) already read the register. `doc_number_issues` is an unrelated table.
- API readers (raw SQL, 7 files, 8 queries): `sites.service` (open_issues count), `dashboard-activity.service` (issues by raised_date), `dashboard-extras.service` (risk section), `contractor-performance.service` (issues by party), `weekly-draft.service` (open issues + owner), `registers.service` (issue/risk label refs, x2 - also missed by the audit).
- No Prisma-model usage anywhere (all raw SQL). The web app has no coupling (register-key strings only).

## The repoint rules (feed-exact)

- Every reader takes the current approved register rows: `register_key = 'issues'/'risks'`, `state = 'approved'`, `is_current`, `voided_at IS NULL`.
- Issues: title = `coalesce(data->>'pending_issue','?')`, detail = `concat_ws(root_cause, corrective_action, remark)`, owner = `data->>'owner_user'` (uuid-regex guarded), raised_date = `p4a_date(data->>'raised_date')`, status = `p4a_status(data->>'issue_status')`, id = `entity_id`, party = `external_party_id`. Rows with no site or an unparseable raised_date were never fed; the site360 branch keeps that filter.
- Risks: code = `coalesce(data->>'risk_id','?')`, statement = `data->>'risk_statement'`, probability/impact = `p4a_num(data->...)`, status = `p4a_status(data->>'status')`. A risk without its assessment was never projected: the dashboard risk section keeps `p4a_num(probability) IS NOT NULL AND p4a_num(impact) IS NOT NULL` (never a 0 score).
- `reg_clean_cell` keeps its semantics: a linkable issue/risk is a current approved register row (a draft was never in the typed table, so it stays unlinkable).

## Migration 3992 order

1. Preflight `reg_projection_guard('issues','issues','link')` and `('risks','risks','link')` (the 3991 guard, link mode: `register_record_id -> register_records.id` + key match).
2. `p4a_feed_on_approved` loses the issues/risks arm; trigger `zz_p4a_feed` recreated with WHEN IN ('change_control','rf_design','acquisition'); `DROP FUNCTION p4a_feed_issue_risk(uuid)`.
3. `site360_master_values` re-stated (3991 text) with only the issue branch repointed; the column list is unchanged.
4. `field_table` maps 'issue'/'risk' to `register_records`; `site_merge_tables` drops the 'issues' row; `data_reset_plan` / `data_reset_core` lose both names (anchor-checked in-place patches, 1629 pattern, tag 3992).
5. `reg_clean_cell` arms and `meeting_action_followup()` repointed (0883 anchors, counted-replace).
6. `DROP TABLE public.issues; DROP TABLE public.risks;` (no external FKs reference either; verified).

## Tests

- `meeting-action-links.test.ts`: seeds issues/risks as approved register rows (the cell types validate against them).
- `site-master-rows.test.ts`: the GA:GE issue columns come from a seeded register row.
- `weekly-draft.test.ts`: the two issues are register rows; the owner is a real user (`owner_user` id), as the feed always wrote `owner_text = NULL`.
- `register-feeds.test.ts`: asserts the register rows and the assessed-only risk filter on the register (the feed assertions are gone with the feed).

ON HOLD: merge only with #2140 on the owner's go-ahead after a fresh backup. The drops are irreversible.

## Archive instead of DROP (CLAUDE-2689-NOTE, data retention)

The thirteen retired tables (the eleven of 3991 and issues, risks of 3992) are not dropped. `legacy_archive_move(table)` (3991) moves each one to the schema
`legacy_archive` with its rows, indexes and sequences. On the way it removes the table's foreign keys, triggers and row-security policies, enables and
forces row security (no policy), sets the owner `pmis_definer`, and revokes every other right including the schema. No application role can read or
write the archive. Nothing deletes a row. The tables go for good only by a later reviewed migration after the retention period the owner sets (the
DROP family stays locked behind his go-ahead). Test: `test/legacy-archive.test.ts`.
