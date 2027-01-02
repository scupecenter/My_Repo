# U-18 PR 2 build notes (working document, not user-facing docs)

Branch feat/u18-issues-risks-retire (worktree ~/w/wt-u18b), stacked on feat/u18-legacy-register-retire @ 5aab85bd31 (PR #2140). Migration 4924 (was 3992 at first; renumbered; scanned all refs 2026-12-03 02:52: used 3990/3991/3995; rescan before push). ON HOLD draft like PR 1: preflight guard + backup-restore rollback note.

## Feed semantics to preserve (061 p4a_feed_issue_risk)
- Issues: projected only when site_id NOT NULL AND raised_date present. title = coalesce(data->>'pending_issue','?'); detail = concat_ws(E'\n', root_cause, corrective_action, remark); owner_id = data->>'owner_user' when uuid-shaped; party_id = r.external_party_id; raised_date/due_date/resolution_date via p4a_date; status = p4a_status(data->>'issue_status')::RegisterStatus; blocked_gate_or_task = nullif(btrim(...),''); custom; register_record_id = r.id; record_version = version_no; typed id = entity_id.
- Risks: projected ONLY when p4a_num(probability) AND p4a_num(impact) both present (unassessed never projected, "never a 0 score" - main requires a reader-side test). risk_code = data->>'risk_id'; statement = risk_statement; category/scope/response/trend text; mitigation = mitigation_action; risk_owner text; action_owner; target/last_review/next_review dates; status = p4a_status(data->>'status'); affected_sites = round(p4a_num(...)); region_id; is_global native.
- Owner display fallback precedent (059 GA-GE register reader): coalesce(users.display_name by owner_user, external_parties.name by external_party_id, data->>'owner_text'). Import wrote data key 'owner_text' even though not in 024 catalog.

## SQL work in migration 4924
1. Preflight: reg_projection_guard('issues','issues','entity') + ('risks','risks','entity') (guard exists from 3991).
2. Writers: drop p4a_feed_issue_risk; re-state p4a_feed_on_approved_record (3991) without the issues/risks arm. No trigger: 3991 dropped zz_p4a_feed and the dispatch runs inside outbound_on_register_record() (patched in by 9880).
3. View site360_master_values: re-state in full from the 3991 text, replacing the issue branch (lines ~228-240 of 3991) with a register read: DISTINCT ON (entity_id) latest approved issues per site (site_id NOT NULL, data ? 'raised_date'), ORDER BY entity_id, version DESC, then per site prefer not-closed (p4a_status <> 'closed') then raised_date DESC like the old (status='closed'), raised_date DESC; columns: title=coalesce(pending_issue,'?'), detail=concat_ws, owner chain per 059, raised_date, status. Keep register_record_id = version-row id for the 132-format columns. 105/106/110/111/118/120 master_values are superseded ancestors - do NOT touch.
4. 883 reg_clean_cell: patch in place the 'issue'/'risk' arms (regexp anchors on the arms 883 added): issue -> EXISTS register_records register_key='issues' AND entity_id=t::uuid AND state<>'voided' AND app_region_check(region_id); risk -> register_key='risks', is_global OR region check.
5. meeting_action_followup(): re-state; issue/risk arms join register_records on entity_id with latest-approved (DISTINCT ON) and p4a_status(...)::text='closed'; risk arm keeps the assessed-only parity (probability+impact present) to match the old typed-table membership.
6. field_table: lose entity types issues/risks; site_merge_tables: drop 'issues' from kept list (3991 comment says "issues stays until part 2"); data_reset_plan/data_reset_core: patch out the two names (anchor-checked, 1629 pattern).
7. Drops: DROP TABLE issues, risks; prisma models Issue, Risk removed; check Site/user back-relations in schema.

## API repoints (data-key mapping)
- sites.service:563 open_issues count -> register issues, site match, p4a_status(issue_status)::text IN ('open','in_progress'), plus feed-guard parity (site_id NOT NULL AND data ? 'raised_date').
- dashboard-activity:53 issues raised_date counts -> data->>'raised_date'.
- dashboard-extras:169 open risks -> assessed-only + status open/in_progress (READ the full select first: which columns).
- contractor-performance:118 issues GROUP BY party_id -> external_party_id (read full query).
- weekly-draft:64 issues LEFT JOIN users owner -> owner_user; read full select for columns (title/status/dates).
- registers.service:874/876 link display lookups -> entity_id IN ..., title->data->>'pending_issue', risk_code->data->>'risk_id'.

## Tests
- register-feeds.test.ts: the issues assertions (title/status/blocked_gate_or_task + open_issues count) and the risk projection test convert to register reads; keep an explicit unassessed-risk test (main's requirement): approved risk without probability/impact must not appear in the readers that mirror the old typed membership.
- meeting-action-links.test.ts, site-master-rows.test.ts, weekly-draft.test.ts: convert seeds/asserts.
- New/updated guard preflight covered by register-projection-guard.test.ts? It tests the guard generically (scratch table) - fine as is.

## Still to read at build time
dashboard-extras:169 full select; contractor-performance:118 full query; weekly-draft:64 full select; registers.service:870-880 context; field_table 9-entity list (3991 section 4) to remove issues/risks rows; prisma schema Issue/Risk models + relations.
