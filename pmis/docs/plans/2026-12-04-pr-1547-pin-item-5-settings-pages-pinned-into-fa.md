# Plan note for PR #1547: Pin item 5: Settings pages pinned into Favourites

Extracted from the diff against `settings-ui/phase6-layout`. It adds no scope. Spec note: `specs/pr-1547-pin-item-5-settings-pages-pinned-into-fa.md`.

## Steps
1. Review the changed code listed in the spec note (240 runtime file(s), 94 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`settings-ui/phase6-layout`).

## Rollback
Revert the PR. The migration 1007_notification_digest_frequency.sql, 1008_notification_escalation.sql, 1020_finance_aging_bands.sql, 1081_site_chain_links.sql, 1155_dependent_register_links.sql, 1167_level_engine_overview.sql, 1379_dashboard_flow.sql, 1450_expiry_radar_sources.sql, 1462_dash_pinned_cards_card.sql, 1494_site_compare.sql, 1501_status_update_teams_list.sql, 1517_wh_rma_supplier_party.sql, 1621_header_aliases.sql, 1626_save_warnings.sql, 2771_file_limits.sql, 2772_job_hours.sql, 666_capacity_plan.sql, 760_expiry_radar_screen.sql, 840_regions_in_lists.sql, 882_quality_snag_site.sql, 946_field_first_options.sql, 948_region_generic_names.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
