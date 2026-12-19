# Plan note for PR #1100: Shell 5/7: saved views in the sidebar and palette (stacked on #1099)

Extracted from the diff against `feat/shell-palette`. It adds no scope. Spec note: `specs/pr-1100-shell-5-7-saved-views-in-the-sidebar-and.md`.

## Steps
1. Review the changed code listed in the spec note (167 runtime file(s), 64 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/shell-palette`).

## Rollback
Revert the PR. The migration 1020_finance_aging_bands.sql, 1081_site_chain_links.sql, 1379_dashboard_flow.sql, 1462_dash_pinned_cards_card.sql, 1494_site_compare.sql, 1501_status_update_teams_list.sql, 1517_wh_rma_supplier_party.sql, 1621_header_aliases.sql, 2771_file_limits.sql, 2772_job_hours.sql, 840_regions_in_lists.sql, 882_quality_snag_site.sql, 946_field_first_options.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
