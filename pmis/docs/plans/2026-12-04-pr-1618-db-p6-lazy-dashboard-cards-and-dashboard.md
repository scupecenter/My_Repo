# Plan note for PR #1618: DB-P6: lazy dashboard cards and dashboard in parts

Extracted from the diff against `dbp4-saved-view-look`. It adds no scope. Spec note: `specs/pr-1618-db-p6-lazy-dashboard-cards-and-dashboard.md`.

## Steps
1. Review the changed code listed in the spec note (177 runtime file(s), 67 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`dbp4-saved-view-look`).

## Rollback
Revert the PR. The migration 202701021612_finance_aging_bands.sql, 202701021613_site_chain_links.sql, 1155_dependent_register_links.sql, 1167_level_engine_overview.sql, 202701021614_dashboard_flow.sql, 202701021615_dash_pinned_cards_card.sql, 202701021616_site_compare.sql, 202701021617_status_update_teams_list.sql, 202701021618_wh_rma_supplier_party.sql, 202701021619_header_aliases.sql, 202701021620_file_limits.sql, 202701021621_job_hours.sql, 840_regions_in_lists.sql, 882_quality_snag_site.sql, 946_field_first_options.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
