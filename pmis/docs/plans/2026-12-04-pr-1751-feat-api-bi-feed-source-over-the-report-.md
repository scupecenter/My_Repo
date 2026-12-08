# Plan note for PR #1751: feat(api): BI feed source over the Report Center (m208, step 3 of 7)

Extracted from the diff against `feat/report-canvas-v2`. It adds no scope. Spec note: `specs/pr-1751-feat-api-bi-feed-source-over-the-report-.md`.

## Steps
1. Review the changed code listed in the spec note (228 runtime file(s), 83 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/report-canvas-v2`).

## Rollback
Revert the PR. The migration 1020_finance_aging_bands.sql, 1081_site_chain_links.sql, 1155_dependent_register_links.sql, 1167_level_engine_overview.sql, 1379_dashboard_flow.sql, 1462_dash_pinned_cards_card.sql, 1494_site_compare.sql, 1501_status_update_teams_list.sql, 1517_wh_rma_supplier_party.sql, 1621_header_aliases.sql, 1701_bi_feed.sql, 1839_report_deliveries.sql, 1847_report_schedules.sql, 1848_report_settings.sql, 1849_report_alerts.sql, 1870_report_designs.sql, 1871_report_company_contacts.sql, 1872_report_public_share.sql, 1873_report_tables_least_privilege.sql, 2771_file_limits.sql, 2772_job_hours.sql, 840_regions_in_lists.sql, 882_quality_snag_site.sql, 946_field_first_options.sql, app_grants.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
